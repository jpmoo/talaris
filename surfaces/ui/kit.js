// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The one copy of what every page does the same way (Kit). Each page grew its
// own: twelve ways of asking twice, nine menus, six month pickers, five
// wordings for "when was this", two answers to what "3" means as a time — and
// they drifted (the audit of 2026-10-27). Here once, and the pages use it.
//
//   Kit.clock, day, fullDay, dayName, monthName, range, relDay, ago, stamp, future, left, month — dates and times,
//     worded one way (check-look fails on a page that words its own with toLocaleDateString)
//   Kit.parseDay, parseTime — what is typed, read one way
//   Kit.pop, popAway, menu — the one pop-up at a time, and a menu in it
//   Kit.monthPicker, timeList — choosing a day, a time
//   Kit.twice — asking before doing
//   Kit.fold, matches, rank, searchBox, debounce — finding by typing
//   Kit.say, empty — what is said back
//
// It needs nothing but the page; Surface (surface.js) tells it the clock setting.

"use strict";
const Kit = (() => {
  /**
   * An element: `attrs` (handlers by `on…`, `class`, the rest as attributes) and its children, flattened, with
   * null, undefined and false left out. Every page's — 18 copies of it had drifted apart (spaghetti audit, 2026-12-14).
   *
   * Null and undefined are no attribute. A true/false attribute that is text — `aria-*`, `draggable`, `spellcheck`,
   * `contenteditable` — is written "true" or "false"; a `data-*` one "true", or not at all (styles ask `[data-x]`);
   * any other is there (true) or not (false), since `disabled="false"` disables. `value` and `checked` are set as what the element holds, which is the only way a
   * textarea's or a select's value is set.
   */
  const SAID_AS_TEXT = /^aria-|^(draggable|spellcheck|contenteditable)$/;
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined) continue;
      if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
      else if (k === "class") e.className = v;
      else if (k === "value") e.value = v;
      else if (k === "checked") e.checked = !!v;
      else if (typeof v === "boolean") { if (SAID_AS_TEXT.test(k)) e.setAttribute(k, String(v)); else if (v) e.setAttribute(k, k.startsWith("data-") ? "true" : ""); }
      else e.setAttribute(k, v);
    }
    e.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
    return e;
  };

  /** Remembered on this machine (localStorage), as JSON: `get(key, otherwise)`, `set(key, value)`; never throws. */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full, or none: not remembered */ } },
  };

  /**
   * A segmented control: a button per `[value, label]`, the current one lit, `pick(value)` on a press. Into `host` (an
   * element, or an element's id), or — with none — a new `span.seg`, returned. `stop`: a press goes no further (a
   * control on a card that opens on a click); `disabled(value)`: a choice that cannot be made. Ten pages had their own.
   */
  function seg(host, choices, current, pick, { stop = false, disabled = null } = {}) {
    const buttons = choices.map(([value, label]) => el("button", {
      type: "button", class: value === current ? "on" : "", disabled: !!(disabled && disabled(value)),
      onclick: (e) => { if (stop) e.stopPropagation(); pick(value); } }, label));
    const into = typeof host === "string" ? document.getElementById(host) : host;
    if (!into) return el("span", { class: "seg" }, buttons);
    into.replaceChildren(...buttons);
    return into;
  }

  // ------------------------------------------------------------ dates and times

  // The clock as Settings has it (Clock: 12 or 24 hour), told by Surface from each page's state.
  let hours = "12";
  function setClock(clock) { if (clock && (clock.hours === "12" || clock.hours === "24")) hours = clock.hours; }

  const pad = (n) => String(n).padStart(2, "0");
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const sameDay = (a, b) => !!(a && b) && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  /**
   * The week's first day, as getDay() counts (0 Sunday … 6 Saturday): the machine's locale's (Intl.Locale's weekInfo,
   * which counts 1 Monday … 7 Sunday), Sunday where the engine cannot say. Every week drawn starts on it — the
   * calendar's, the month pickers', Notes' dailies — so it is said once, here.
   */
  const WEEK_START = (() => {
    try {
      const l = new Intl.Locale(navigator.language || "en-US");
      const w = typeof l.getWeekInfo === "function" ? l.getWeekInfo() : l.weekInfo;
      return w && w.firstDay ? w.firstDay % 7 : 0;
    } catch { return 0; }
  })();
  /** How far into its week a day is: 0 on the week's first day. */
  const weekDay = (d) => (d.getDay() - WEEK_START + 7) % 7;
  /** The day its week starts on, at midnight. */
  const startOfWeek = (d) => addDays(startOfDay(d), -weekDay(d));
  /** The week's days in order from its first, a letter each, for a month's grid. */
  const weekLetters = () => Array.from({ length: 7 }, (_, i) => "SMTWTFS"[(WEEK_START + i) % 7]);
  const days = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / 86400000);
  const asDate = (x) => (x instanceof Date ? x : new Date(x));
  // The year, only when it is not this one.
  const yearIf = (d) => (d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {});

  /** "2:14 PM", or "14:14" with a 24-hour clock. */
  function clock(x, { seconds = false } = {}) {
    return asDate(x).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: hours !== "24" });
  }
  /** An hour on its own, for a day's gutter: "2 PM", or "14:00" with a 24-hour clock. */
  const hour = (h) => (hours === "24" ? `${pad(h)}:00` : new Date(2000, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric" }));
  /** A time of day given in minutes after midnight, as `clock` says it. */
  const minutes = (m) => clock(new Date(2000, 0, 1, Math.floor(m / 60), m % 60));
  /**
   * "Fri, Oct 30" — the year only when it is not this one; `weekday: false` for "Oct 30", `weekday: "long"` for
   * "Friday, Oct 30"; `month: "long"` for "Fri, October 30"; `year: true` for the year always.
   */
  function day(x, { weekday = true, month = "short", year = null } = {}) {
    const d = asDate(x);
    return d.toLocaleDateString("en-US", { ...(weekday ? { weekday: weekday === "long" ? "long" : "short" } : {}), month, day: "numeric",
      ...(year ? { year: "numeric" } : year === false ? {} : yearIf(d)) });
  }
  /** A day said whole, for a heading or a tip: "Thursday, November 26, 2026". */
  const fullDay = (x) => asDate(x).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  /** "Thu", or "Thursday" with "long". */
  const dayName = (x, style = "short") => asDate(x).toLocaleDateString("en-US", { weekday: style === "long" ? "long" : "short" });
  /** "November", or "Nov" with "short": of a date, or of a month's number (0 for January). */
  const monthName = (x, style = "long") => (typeof x === "number" ? new Date(2000, x, 1) : asDate(x)).toLocaleDateString("en-US", { month: style === "short" ? "short" : "long" });
  /**
   * Two days as one stretch, with an en dash: "Nov 2 – 8, 2026" in one month, "Nov 30 – Dec 6, 2026" across two,
   * "Dec 28, 2026 – Jan 3, 2027" across a year. Calendar's, a week's, a task view's — one wording.
   */
  function range(a, b) {
    const s = asDate(a), e = asDate(b);
    const md = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    if (s.getFullYear() !== e.getFullYear()) return `${md(s)}, ${s.getFullYear()} – ${md(e)}, ${e.getFullYear()}`;
    if (s.getMonth() === e.getMonth()) return `${md(s)} – ${e.getDate()}, ${e.getFullYear()}`;
    return `${md(s)} – ${md(e)}, ${e.getFullYear()}`;
  }
  /** A day as near as it is: "Today", "Tomorrow", "Yesterday", "Thu" in the coming week, else "Oct 30". */
  function relDay(x) {
    const d = asDate(x), n = days(d, new Date());
    if (n === 0) return "Today";
    if (n === 1) return "Tomorrow";
    if (n === -1) return "Yesterday";
    if (n > 1 && n < 7) return d.toLocaleDateString("en-US", { weekday: "short" });
    return day(d, { weekday: false });
  }
  /** When something happened: "now", "5 min ago", "2:14 PM" today, "Yesterday", "Mon" this week, else "Oct 3". */
  function ago(x) {
    const d = asDate(x), mins = Math.floor((Date.now() - d) / 60000), n = days(d, new Date());
    if (mins < 1) return "now";
    if (mins < 60) return `${mins} min ago`;
    if (n === 0) return clock(d);
    if (n === -1) return "Yesterday";
    if (n > -7) return d.toLocaleDateString("en-US", { weekday: "short" });
    return day(d, { weekday: false });
  }
  /** A moment, day and time: "2:14 PM" today, "Yesterday 2:14 PM", else "Oct 30 · 2:14 PM". */
  function stamp(x) {
    const d = asDate(x), n = days(d, new Date());
    if (n === 0) return clock(d);
    if (n === -1 || n === 1) return `${n < 0 ? "Yesterday" : "Tomorrow"} ${clock(d)}`;
    return `${day(d, { weekday: false })} · ${clock(d)}`;
  }
  /** "4:32", or "1:04:32" past the hour: a count down. */
  function left(ms) {
    const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  }
  /** Something to come: counted down within the hour, the time today, "Tomorrow 2:15 PM", "Thu 2:15 PM", else the day and time. */
  function future(x) {
    const d = asDate(x), ms = d - Date.now(), n = days(d, new Date());
    if (ms <= 0) return "now";
    if (ms < 3600000) return left(ms);
    if (n === 0) return clock(d);
    if (n === 1) return `Tomorrow ${clock(d)}`;
    if (n < 7) return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${clock(d)}`;
    return `${day(d, { weekday: false })} · ${clock(d)}`;
  }
  /** "October 2026". */
  const month = (x) => asDate(x).toLocaleDateString("en-US", { month: "long", year: "numeric" });

  // ------------------------------------------------------------ reading what is typed

  const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  /**
   * "today", "tom", "fri", "next fri", "+3", "in 2w", "10/30", "10/30/27",
   * "oct 30", "30 oct", "2026-10-30" — a day, or null. A weekday is the coming
   * one, today counting ("fri" on a Friday is today; "next fri" a week on). A
   * month and day with no year is the next one to come — or, with `past` (a
   * birthday, a day met), this year's, and a two-year "80" is 1980.
   */
  function parseDay(text, { past = false } = {}) {
    let t = String(text || "").trim().toLowerCase().replace(/\s+/g, " ").replace(/^[a-z]{3,}, (?=[a-z]{3,}\.? \d)/, "");
    const next = /^next /.test(t);
    t = t.replace(/^(next|this|on) /, "");
    const today = startOfDay(new Date());
    if (!t) return null;
    if (/^(today|tod|now)$/.test(t)) return today;
    if (/^(tomorrow|tom|tmr|tmrw)$/.test(t)) return addDays(today, 1);
    if (/^yesterday$/.test(t)) return addDays(today, -1);
    let m = t.match(/^(?:\+|in )(\d+) ?(d|day|days|w|wk|week|weeks|m|mo|month|months)?$/);
    if (m) {
      const n = Number(m[1]), u = (m[2] || "d")[0];
      return u === "w" ? addDays(today, 7 * n) : u === "m" ? new Date(today.getFullYear(), today.getMonth() + n, today.getDate()) : addDays(today, n);
    }
    const wd = WEEKDAYS.findIndex((w) => t.length >= 2 && (w.startsWith(t) || t.startsWith(w)));
    if (wd >= 0 && /^[a-z]+$/.test(t)) {
      const ahead = (wd - today.getDay() + 7) % 7;
      return addDays(today, next && ahead === 0 ? 7 : ahead);
    }
    m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
    m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
    if (m) return ahead(Number(m[1]), Number(m[2]), m[3]);
    m = t.match(/^([a-z]{3,})\.? (\d{1,2})(?:,? (\d{4}))?$/) || t.match(/^(\d{1,2}) ([a-z]{3,})\.?(?: (\d{4}))?$/);
    if (m) {
      const [word, d] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
      const mo = MONTHS.findIndex((x) => word.startsWith(x));
      if (mo >= 0) return ahead(mo + 1, Number(d), m[3]);
    }
    return null;
    function valid(y, mo, d) { const x = new Date(y, mo - 1, d); return x.getMonth() === mo - 1 && x.getDate() === d ? x : null; }
    function ahead(mo, d, y) {
      if (y && y.length === 2 && past) return valid((Number(y) > today.getFullYear() % 100 ? 1900 : 2000) + Number(y), mo, d);
      if (y) return valid(y.length === 2 ? 2000 + Number(y) : Number(y), mo, d);
      if (past) return valid(today.getFullYear(), mo, d);
      const x = valid(today.getFullYear(), mo, d);
      return x && x < today ? valid(today.getFullYear() + 1, mo, d) : x;
    }
  }

  /** A task in a line: "Call the bank !tomorrow #phone" — a due date and tags by a word each. */
  function quickTask(text) {
    const words = [], tags = [];
    let due = null;
    for (const w of text.split(/\s+/)) {
      const bang = w.match(/^!(\S+)$/);
      if (bang) {
        const k = bang[1].toLowerCase();
        // Read as every page reads a day (kit.js): "!fri", "!tomorrow", "!+3", "!oct 30".
        const day = parseDay(k);
        if (day) { due = isoDay(day); continue; }
      }
      const tag = w.match(/^#([\p{L}\p{N}_/-]+)$/u);
      if (tag) { if (!tags.includes(tag[1])) tags.push(tag[1]); continue; }
      words.push(w);
    }
    return { title: words.join(" ").trim(), due, tags };
  }

  /** "9", "9:30", "930", "9:30 pm", "21:30", "noon", "midnight" — minutes after midnight, or null. A bare 1–6 is the afternoon. */
  function parseTime(text) {
    const t = String(text || "").trim().toLowerCase().replace(/\s+/g, "").replace(/\.m\.?$/, "m").replace(/\./g, "");
    if (t === "noon") return 12 * 60;
    if (t === "midnight") return 0;
    const m = t.match(/^(\d{1,2})(?::?(\d{2}))?(a|am|p|pm)?$/);
    if (!m) return null;
    let h = Number(m[1]); const mi = Number(m[2] || 0);
    if (mi > 59) return null;
    if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3][0] === "p" ? 12 : 0); }
    // Nobody meets at 3 in the morning.
    else if (!m[2] && h >= 1 && h <= 6) h += 12;
    if (h > 23) return null;
    return h * 60 + mi;
  }

  // ------------------------------------------------------------ the one pop-up at a time

  /*
   * No browser pickers — a <select>, a date or a time field opens a window of
   * the engine's own, which a layer surface cannot hold — so menus, days and
   * times are drawn in the page, one at a time, in one holder. Under what
   * opened it, or above when there is more room there; kept on screen; as tall
   * as there is room for, then scrolling. A press elsewhere, Escape, or the
   * page's size changing puts it away; a press on what opened it is that one's
   * to decide (it toggles).
   */
  let holder = null, opener = null, closed = null;
  function popAway() {
    if (!holder || holder.hidden) return;
    holder.hidden = true;
    holder.replaceChildren();
    opener = null;
    const was = closed; closed = null;
    if (was) was();
  }
  const isOpen = () => !!holder && !holder.hidden;
  /** What opened the pop-up out now (a press on it again puts it away: the page's to decide). */
  const openedBy = () => (isOpen() ? opener : null);
  function pop(at, content, { onClose = null } = {}) {
    if (!holder) {
      holder = el("div", { class: "kit-pop", hidden: true });
      document.body.append(holder);
      document.addEventListener("pointerdown", (e) => {
        if (!isOpen() || holder.contains(e.target) || (opener && opener.contains && opener.contains(e.target))) return;
        popAway();
      }, true);
      // Narrower or wider (the screen turned): put away. Only shorter or taller is the on-screen keyboard coming or
      // going, which the page is made room for — put away then, a menu with a search went as its keyboard came, and
      // the keyboard with it (2026-11-15).
      let wide = innerWidth;
      addEventListener("resize", () => { if (innerWidth !== wide) { wide = innerWidth; popAway(); } });
      // The page scrolled under it: what opened it has moved away.
      document.addEventListener("scroll", (e) => { if (isOpen() && !holder.contains(e.target)) popAway(); }, true);
      // Escape puts the pop-up away and nothing else: first, before the page hears it.
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && isOpen()) { e.preventDefault(); e.stopImmediatePropagation(); popAway(); }
      }, true);
    }
    popAway();
    opener = at instanceof Element ? at : (at.opener || null);
    closed = onClose;
    holder.replaceChildren(content);
    holder.hidden = false;
    holder.style.maxHeight = "";
    const r = opener ? opener.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
    const w = holder.offsetWidth, below = innerHeight - r.bottom - 8, above = r.top - 8;
    const up = holder.offsetHeight > below && above > below;
    holder.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
    const h = holder.offsetHeight;
    holder.style.left = `${Math.max(4, Math.min(r.left, innerWidth - w - 6))}px`;
    holder.style.top = `${Math.max(4, up ? r.top - h - 4 : Math.min(r.bottom + 4, innerHeight - h - 6))}px`;
    return holder;
  }
  /**
   * A menu: items `{label, act, on, color, sub, title, disabled}` or "sep".
   * Under `at` (an element, or {x, y}); the arrow keys move through it and
   * Enter chooses; longer than eight, a box on top narrows it as it is typed
   * (Enter there takes the first left). `opts.typed(q)`: an item made of what
   * was typed, shown below what matches it (and the box always there), for
   * a choice that need not be in the list — someone new by name.
   */
  function menu(at, items, opts = {}) {
    let hot = -1, buttons = [];
    const real = items.filter((it) => it !== "sep" && !it.head);
    const list = el("div", { class: "menu-list", role: "menu" });
    const draw = (q = "") => {
      const made = q.trim() && opts.typed ? opts.typed(q.trim()) : null;
      const found = q ? real.filter((it) => matches(q, it.label)) : items;
      const shown = made ? [...found, ...(found.length ? ["sep"] : []), made] : found;
      buttons = [];
      hot = -1;
      list.replaceChildren(...shown.map((it) => {
        if (it === "sep") return el("div", { class: "menu-sep" });
        if (it.head) return el("div", { class: "menu-head" }, it.head);
        const b = el("button", { class: "menu-item" + (it.on ? " on" : ""), title: it.title || null, disabled: it.disabled || null,
          onclick: (e) => { e.stopPropagation(); popAway(); it.act(); } },
          // Marked with a dot where chosen, as the bar's menus mark theirs (popup.js): every item, so the labels line up.
          opts.dots ? el("span", { class: "tick" }, it.on ? "●" : "") : null,
          it.color ? el("span", { class: "sw", style: `background:${it.color}` }) : null,
          el("span", { class: "lbl" }, it.label), it.sub ? el("span", { class: "n" }, it.sub) : null);
        buttons.push(b);
        return b;
      }));
      if (!buttons.length) list.append(empty("Nothing matches"));
    };
    const mark = () => buttons.forEach((b, i) => { b.classList.toggle("hot", i === hot); if (i === hot) b.scrollIntoView({ block: "nearest" }); });
    const keys = (e) => {
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && buttons.length) {
        e.preventDefault();
        hot = (hot + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        mark();
      } else if (e.key === "Enter" && buttons.length) {
        e.preventDefault();
        buttons[Math.max(0, hot)].click();
      }
    };
    draw();
    const filter = real.length > 8 || opts.typed ? el("input", { type: "text", class: "kit-filter", spellcheck: "false", placeholder: opts.typed ? "Find, or a new name" : "Find" }) : null;
    if (filter) filter.addEventListener("input", () => draw(filter.value));
    const box = el("div", { tabindex: "-1" }, filter, list);
    if (opts.width) box.style.minWidth = `${opts.width}px`;
    box.addEventListener("keydown", keys);
    pop(at, box, opts);
    // Opened on what is chosen: lit, and scrolled to.
    if (opts.dots) { hot = buttons.findIndex((b) => b.classList.contains("on")); if (hot >= 0) mark(); }
    (filter || box).focus();
    return box;
  }

  /**
   * A choice of one, drawn as a field (`.pick`) and chosen from in Kit's own menu — never the engine's pulldown
   * (`<select>`), which opens as a window of its own here: slow to come, flashing white, at times not taking the
   * press at all (the listening review, 2026-12-08). `options`: `{value, label}`, or `{head}` for a heading over
   * those after it; `pick(value)` is told a change. The button's `value` reads and sets what is chosen.
   */
  function choice(options, value, pick, { cls = "", title = null } = {}) {
    let now = value;
    const lbl = el("span", { class: "lbl" });
    const b = el("button", { type: "button", class: `pick kit-choice${cls ? ` ${cls}` : ""}`, title }, lbl, el("span", { class: "kit-caret" }, "▾"));
    const show = () => {
      const o = options.find((x) => !x.head && x.value === now) || options.find((x) => !x.head);
      lbl.textContent = o ? o.label : "";
    };
    show();
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (openedBy() === b) { popAway(); return; }
      menu(b, options.map((o) => (o.head ? { head: o.head } : { label: o.label, on: o.value === now,
        act: () => { if (o.value === now) return; now = o.value; show(); pick(o.value); } })), { dots: true, width: b.offsetWidth });
    });
    Object.defineProperty(b, "value", { get: () => now, set: (v) => { now = v; show(); } });
    return b;
  }

  // ------------------------------------------------------------ choosing a day, a time

  /**
   * A month to choose a day in: the week's first day first, today ringed, the chosen one
   * lit; ‹ › by the month. `chips`: quick choices under it, each
   * `[label, date | value]` (the standard set: `Kit.DAY_CHIPS`, with Clear when
   * `clear` is set) — the first a button, the rest in a pulldown beside it,
   * Clear last. `pick` is given the day (or a chip's value).
   */
  /**
   * The quick days, the same everywhere: today, a day and a week on from `base` (the day chosen, else today),
   * and each day of the next week — the first of its name strictly after today, Monday first.
   */
  const DAY_CHIPS = (base = null) => {
    const t = startOfDay(new Date()), b = base ? startOfDay(base) : t;
    const next = (dow) => addDays(t, ((dow - t.getDay() + 7) % 7) || 7);
    return [["Today", t], ["+1 day", addDays(b, 1)], ["+1 week", addDays(b, 7)],
      ...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => [`Next ${d}`, next((i + 1) % 7)])];
  };
  function monthPicker(chosen, pick, { chips = null, clear = false, years = false } = {}) {
    let month0 = new Date((chosen || new Date()).getFullYear(), (chosen || new Date()).getMonth(), 1);
    const wrap = el("div", { class: "kit-mini" });
    const choose = (e, v) => { e.stopPropagation(); popAway(); pick(v); };
    const draw = () => {
      const first = startOfWeek(month0);
      const step = (n) => (e) => { e.stopPropagation(); month0 = new Date(month0.getFullYear(), month0.getMonth() + n, 1); draw(); };
      const prev = el("button", { class: "icon-btn", title: "The month before", onclick: step(-1) }), next = el("button", { class: "icon-btn", title: "The month after", onclick: step(1) });
      prev.innerHTML = Icons.prev(); next.innerHTML = Icons.next();
      // A year at a time too, for a day long ago (a birthday).
      const back = years ? el("button", { class: "icon-btn", title: "The year before", onclick: step(-12) }, "«") : null;
      const on = years ? el("button", { class: "icon-btn", title: "The year after", onclick: step(12) }, "»") : null;
      const chip = ([label, v]) => el("button", { class: "t-btn", onclick: (e) => choose(e, v) }, label);
      const [lead, ...rest] = chips || [];
      // The rest in a pulldown of the picker's own, opening up over the month: one pop-up at a time.
      let more = null;
      if (rest.length) {
        const list = el("div", { class: "menu-list kit-more-list", role: "menu", hidden: true },
          rest.map(([label, v]) => el("button", { class: "menu-item", onclick: (e) => choose(e, v) }, el("span", { class: "lbl" }, label))));
        const btn = el("button", { class: "t-btn", "aria-haspopup": "menu", onclick: (e) => { e.stopPropagation(); list.hidden = !list.hidden; } }, "More ▾");
        more = el("span", { class: "kit-more" }, btn, list);
        wrap.onpointerdown = (e) => { if (!more.contains(e.target)) list.hidden = true; };
      }
      const quick = [lead ? chip(lead) : null, more, clear ? chip(["Clear", null]) : null].filter(Boolean);
      wrap.replaceChildren(
        el("div", { class: "kit-mini-head" }, back, prev, el("span", { class: "m" }, month(month0)), next, on),
        el("div", { class: "kit-mini-grid" },
          weekLetters().map((d) => el("span", { class: "dow" }, d)),
          Array.from({ length: 42 }, (_, i) => {
            const d = addDays(first, i);
            return el("button", { class: "day" + (d.getMonth() !== month0.getMonth() ? " other" : "") + (sameDay(d, chosen) ? " on" : "") + (sameDay(d, new Date()) ? " today" : ""),
              onclick: (e) => choose(e, d) }, String(d.getDate()));
          })),
        // None, when there are none: replaceChildren writes a null out as the word.
        ...(quick.length ? [el("div", { class: "kit-chips" }, quick)] : []));
    };
    draw();
    return wrap;
  }
  /** Times of day by the quarter hour, scrolled to the chosen one. `pick` is given minutes after midnight. */
  function timeList(current, pick) {
    const list = el("div", { class: "kit-times" });
    for (let m = 0; m < 24 * 60; m += 15) {
      list.append(el("button", { class: "time" + (m === current ? " on" : ""), onclick: (e) => { e.stopPropagation(); popAway(); pick(m); } }, minutes(m)));
    }
    setTimeout(() => { const on = list.querySelector(".on") || list.children[Math.floor((current ?? 540) / 15)]; if (on) list.scrollTop = on.offsetTop - 60; }, 0);
    return list;
  }

  // ------------------------------------------------------------ asking before doing

  /*
   * The first press only says what the second will do: the button reads
   * `ask` ("Delete it?"), in the danger color, for four seconds; a second
   * press does it; Escape, or the time running out, puts it back. Kept by
   * `key` across a redraw, so a list drawn again each second keeps its asking.
   */
  const ASK_MS = 4000;
  const armed = new Map(); // key → time it stops asking
  const labels = new WeakMap(); // button → what it said before it asked
  const live = (k) => (armed.get(k) || 0) > Date.now();
  function paint(button, k, ask) {
    if (!labels.has(button)) labels.set(button, button.innerHTML);
    const on = live(k);
    button.classList.toggle("armed", on);
    // Asking, the question in place of its words — its icon kept, so the row does not jump.
    const icon = button.querySelector(":scope > svg.ic");
    if (on) button.replaceChildren(...(icon ? [icon] : []), ask); else button.innerHTML = labels.get(button);
  }
  /**
   * Inside a press's own handler: false the first time (the button now asks),
   * true the second (do it). `key` keeps the asking across a redraw.
   */
  function ask(button, { key, ask: question, ms = ASK_MS }) {
    const k = key || button;
    if (live(k)) { armed.delete(k); paint(button, k, question); return true; }
    armed.set(k, Date.now() + ms);
    paint(button, k, question);
    setTimeout(() => { if (!live(k)) { armed.delete(k); if (button.isConnected) paint(button, k, question); } }, ms + 20);
    if (!button.dataset.kitAsks) {
      button.dataset.kitAsks = "1";
      button.addEventListener("keydown", (e) => { if (e.key === "Escape" && live(k)) { e.stopPropagation(); armed.delete(k); paint(button, k, question); } });
    }
    return false;
  }
  /** A button that asks before it acts (`ask` below, as its whole press). Drawn again under the same key, it is still asking. */
  function twice(button, { key, ask: question, act, ms = ASK_MS }) {
    const k = key || button;
    if (live(k)) paint(button, k, question);
    button.addEventListener("click", (e) => { e.stopPropagation(); if (ask(button, { key: k, ask: question, ms })) act(); });
    return button;
  }
  /** Whether a key is asking now (a redraw paints it so). */
  const asking = (key) => live(key);
  /** Asking no more (a menu shown afresh): the button says what it said. */
  function unask(button, key) { const k = key || button; armed.delete(k); if (button && labels.has(button)) { button.classList.remove("armed"); button.innerHTML = labels.get(button); } }

  // ------------------------------------------------------------ another clock

  /** An instant as it reads on `zone`: "YYYY-MM-DDTHH:MM"; null if `zone` is no zone. */
  function onClock(ms, zone) {
    try {
      const p = {};
      for (const x of new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms))) p[x.type] = x.value;
      return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
    } catch { return null; }
  }
  /** A time written on `zone`, as an ISO instant to show here; as written, with no zone or none it can read. */
  function fromClock(wall, zone) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(wall));
    if (!zone || !m) return wall;
    const utc = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
    const off = (at) => { const c = onClock(at, zone); return c ? Date.parse(`${c}:00Z`) - Math.floor(at / 60000) * 60000 : null; };
    const first = off(utc);
    if (first === null) return wall;
    return new Date(utc - off(utc - first)).toISOString();
  }

  // ------------------------------------------------------------ finding by typing

  /** Lower case, accents gone: "Käufer" finds "kaufer". */
  const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  /** Every word typed is somewhere in one of `texts`. */
  function matches(query, ...texts) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = texts.map(fold).join(" \u0000 ");
    return words.every((w) => hay.includes(w));
  }
  /** How well `text` answers `query`: whole, then its start, then a word's start, then anywhere; 0 for not at all. */
  function rank(query, text) {
    const q = fold(query).trim(), t = fold(text);
    if (!q) return 1;
    if (t === q) return 100;
    if (t.startsWith(q)) return 80;
    if (new RegExp(`(^|[^a-z0-9])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t)) return 60;
    return matches(q, t) ? 40 : 0;
  }
  /** A box typed into to narrow a list: Escape clears it first (and goes no further); empty, Escape is the page's. */
  function searchBox(input, onChange) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && input.value) {
        e.preventDefault();
        e.stopPropagation();
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        if (onChange) onChange("");
      }
    });
    return input;
  }
  /*
   * A list gone through by the keys (UX-AUDIT 2.7), the same in every panel: ↑ and ↓ row to row, Home and End to
   * the ends, Enter does what a press on the row does. Tab reaches the list once — at its chosen row (`chosen`), else
   * its first — and the arrows take it on from there (each row focusable, one at a time in the Tab order). `rows` is a
   * selector inside `box`, read again at every key, so a list drawn anew is still the list; `open(row)` is Enter's,
   * by default the row's own press. Keys in a field inside the list are the field's.
   */
  function listNav(box, rows, { chosen = ".on", open = (row) => row.click() } = {}) {
    if (!box || box.dataset.kitListNav) return box;
    box.dataset.kitListNav = "1";
    const all = () => [...box.querySelectorAll(rows)].filter((r) => r.offsetParent !== null);
    const roving = () => {
      const list = all();
      if (!list.length) return;
      const now = list.find((r) => r === document.activeElement) || list.find((r) => r.matches(chosen)) || list[0];
      for (const r of list) {
        const want = r === now ? "0" : "-1";
        if (r.getAttribute("tabindex") !== want) r.setAttribute("tabindex", want);
      }
    };
    box.addEventListener("keydown", (e) => {
      const t = e.target;
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      const list = all();
      if (!list.length) return;
      const here = t.closest && t.closest(rows);
      const i = here ? list.indexOf(here) : -1;
      let to = null;
      if (e.key === "ArrowDown") to = list[Math.min(list.length - 1, i + 1)];
      else if (e.key === "ArrowUp") to = list[Math.max(0, i < 0 ? 0 : i - 1)];
      else if (e.key === "Home") to = list[0];
      else if (e.key === "End") to = list[list.length - 1];
      else if (e.key === "Enter" && here && t === here) { e.preventDefault(); open(here); return; }
      if (!to) return;
      e.preventDefault();
      for (const r of list) r.setAttribute("tabindex", r === to ? "0" : "-1");
      to.focus();
      to.scrollIntoView({ block: "nearest" });
    });
    // Kept as the list is drawn again: once for each batch of changes (the tabindex set here is not one of them).
    new MutationObserver(roving).observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    roving();
    return box;
  }

  /** How long typing pauses before a search is asked of the core: the same everywhere. */
  const SEARCH_MS = 200;
  /** One call after typing has paused: the same pause everywhere. */
  function debounce(fn, ms = SEARCH_MS) {
    let t = null;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }

  // ------------------------------------------------------------ dragging

  /*
   * By pointer, never the browser's drag and drop: that goes through the
   * compositor's drag protocol, which a layer surface does not take part in
   * (found by the task views; the drawers and Tasks used it, and the dock,
   * which trades places along its row as it goes, never did). A copy follows
   * the pointer; whatever is under it that takes what is carried says where it
   * lands — above, below, or in — with the one drop line every list has; near
   * the edge of what scrolls, it scrolls. The press that ends a drag is not a
   * click on what was dragged.
   */
  const MARKS = { above: "drop-above", below: "drop-below", in: "drop-in" };
  let carrying = null; // { payload, node }
  const unmark = (z) => { if (z) { z.classList.remove("kit-over", ...Object.values(MARKS)); } };
  /** Whatever holds what is under the pointer and scrolls. */
  function scroller(hit) {
    for (let e = hit; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (/(auto|scroll)/.test(cs.overflowY + cs.overflowX) && (e.scrollHeight > e.clientHeight || e.scrollWidth > e.clientWidth)) return e;
    }
    return null;
  }
  /**
   * `node` can be picked up and carried: `payload` is what a zone is given (or
   * a function giving it, asked as it is picked up — the rows chosen then).
   * Not from a button or a field inside it (`ignore`), and only once it has
   * moved a few pixels, so a press is still a press.
   */
  function draggable(node, payload, { ignore = "button, input, textarea, select, a, .no-drag", onStart = null } = {}) {
    // A finger, as on a phone: held a moment, the item is picked up and follows it; moved at once, the finger
    // scrolls what is under it, as it would anywhere — these items fill whole lists. Picked up, the page is kept
    // from scrolling (a touchmove not passive, its default prevented), or the engine took the drag back.
    let held = false;
    // On an iPhone a finger held still is also Safari's own long press — selecting the words, its menu — which takes
    // the touch away (pointercancel) before the item is picked up: neither, on what can be dragged (kit.css).
    node.classList.add("kit-draggable");
    node.addEventListener("contextmenu", (e) => { if (held) e.preventDefault(); });
    node.addEventListener("touchmove", (e) => { if (held) e.preventDefault(); }, { passive: false });
    node.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || (ignore && e.target.closest(ignore))) return;
      const sx = e.clientX, sy = e.clientY;
      const touch = e.pointerType === "touch";
      let ready = !touch, holdTimer = null;
      if (touch) {
        holdTimer = setTimeout(() => { ready = true; held = true; node.classList.add("kit-held"); }, 350);
      }
      let ghost = null, over = null, where = null, got = null;
      const move = (ev) => {
        if (!ghost) {
          if (!ready) {
            // Moved before it was held: a scroll, not a drag.
            if (Math.hypot(ev.clientX - sx, ev.clientY - sy) >= 8) { clearTimeout(holdTimer); up(ev); }
            return;
          }
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
          popAway();
          const r = node.getBoundingClientRect();
          ghost = node.cloneNode(true);
          ghost.classList.add("kit-ghost");
          Object.assign(ghost.style, { width: `${r.width}px`, left: `${r.left}px`, top: `${r.top}px` });
          document.body.append(ghost);
          node.classList.add("kit-dragging");
          document.body.classList.add("kit-drag-on");
          got = typeof payload === "function" ? payload() : payload;
          carrying = { payload: got, node };
          if (onStart) onStart();
        }
        ghost.style.transform = `translate(${ev.clientX - sx}px, ${ev.clientY - sy}px)`;
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        let z = hit && hit.closest("[data-kit-drop]");
        while (z && !(z.kitZone.accepts(got, node))) z = z.parentElement && z.parentElement.closest("[data-kit-drop]");
        const w = z ? z.kitZone.where(ev, z, got) : null;
        if (z !== over || w !== where) {
          unmark(over);
          over = z; where = w;
          if (over) { over.classList.add("kit-over"); if (MARKS[where]) over.classList.add(MARKS[where]); }
        }
        const sc = scroller(hit);
        if (sc) {
          const b = sc.getBoundingClientRect(), edge = 36;
          if (ev.clientY > b.bottom - edge) sc.scrollTop += 14; else if (ev.clientY < b.top + edge) sc.scrollTop -= 14;
          if (ev.clientX > b.right - edge) sc.scrollLeft += 14; else if (ev.clientX < b.left + edge) sc.scrollLeft -= 14;
        }
      };
      const up = (ev) => {
        clearTimeout(holdTimer);
        held = false;
        node.classList.remove("kit-held");
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
        if (!ghost) return;
        ghost.remove();
        node.classList.remove("kit-dragging");
        document.body.classList.remove("kit-drag-on");
        unmark(over);
        carrying = null;
        const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
        addEventListener("click", swallow, true);
        setTimeout(() => removeEventListener("click", swallow, true), 0);
        if (ev.type === "pointerup" && over) over.kitZone.drop(got, where, ev, node);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    });
    return node;
  }
  /** Where on `node` the pointer is: its upper or lower half, or — when `into` — the top and bottom thirds, and in between. */
  function halves(ev, node, into = false) {
    const b = node.getBoundingClientRect(), f = (ev.clientY - b.top) / b.height;
    if (!into) return f < .5 ? "above" : "below";
    return f < .3 ? "above" : f > .7 ? "below" : "in";
  }
  /**
   * `node` takes what is carried: `accepts(payload, dragged)` says whether,
   * `where(ev, node, payload)` where on it (default: above or below by the
   * half; null for no line, the whole of it lit), `drop(payload, where, ev,
   * dragged)` what happens.
   */
  function dropZone(node, { accepts = () => true, where = (ev, n) => halves(ev, n), drop }) {
    node.dataset.kitDrop = "1";
    node.kitZone = { accepts, where, drop };
    return node;
  }
  /** What is being carried now, if anything. */
  const carried = () => (carrying ? carrying.payload : null);

  // ------------------------------------------------------------ asking the core

  /*
   * Every page asks the core through its bridge and hears back by id: one book
   * of what is waiting, kept the same way. A 2xx answer is the answer; any
   * other is an error in the core's words ("the core answered 404" when it
   * gave none); no bridge is "Not connected"; and an answer that never comes
   * is given up on (longer than the slowest the process waits, a backup's)
   * rather than left pending for ever.
   */
  const CORE_GIVE_UP_MS = 11 * 60 * 1000;
  /**
   * A task's right-click, wherever one is shown: what the page gives (`items`), then Pin or Unpin (the date pill and
   * Today, core's tasks.ts). `ask` is the page's call to the core, asked first whether it is pinned, so no list has to know.
   */
  async function taskMenu(e, { id, ask, done = false, items = [], after = () => {}, failed = () => {} }) {
    e.preventDefault();
    e.stopPropagation();
    const at = { x: e.clientX, y: e.clientY };
    let pin = [];
    try {
      const pinned = (await ask("GET", "/tasks/pinned")).some((r) => r.id === id);
      if (pinned || !done) pin = [{ label: pinned ? "Unpin" : "Pin for today", act: () => ask("POST", `/tasks/${encodeURIComponent(id)}/pin`, { on: !pinned }).then(after).catch(failed) }];
    } catch { /* a core too old to pin, or away: the rest of the menu */ }
    const all = [...items, ...(items.length && pin.length ? ["sep"] : []), ...pin];
    if (all.length) menu(at, all);
  }

  function core(send) {
    const waiting = new Map();
    let next = Math.floor(Math.random() * 1e9);
    function call(method, path, body) {
      return new Promise((ok, fail) => {
        const id = String(++next);
        const timer = setTimeout(() => { if (waiting.delete(id)) fail(new Error("The core did not answer")); }, CORE_GIVE_UP_MS);
        waiting.set(id, (status, data) => {
          clearTimeout(timer);
          if (status >= 200 && status < 300) ok(data);
          else fail(new Error((data && data.error) || `The core answered ${status}`));
        });
        let sent = false;
        try { sent = send(id, method, path, body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)) !== false; } catch { sent = false; }
        if (!sent) { clearTimeout(timer); waiting.delete(id); fail(new Error("Not connected")); }
      });
    }
    /** An answer come back: `{id, status, data}`, or its three parts (data as text, read as JSON when it is). */
    function reply(id, status, data) {
      if (id && typeof id === "object") ({ id, status, data } = id);
      const done = waiting.get(String(id));
      if (!done) return;
      waiting.delete(String(id));
      if (typeof data === "string") { try { data = JSON.parse(data); } catch { /* words, as they are */ } }
      done(status, data);
    }
    return { call, reply };
  }

  // ------------------------------------------------------------ what is said back

  /**
   * A line said back, in sentence case: an error stays until something else is
   * said; anything else goes after a few seconds.
   */
  const sayTimers = new WeakMap();
  function say(target, text, error = false, ms = 5000) {
    if (!target) return;
    clearTimeout(sayTimers.get(target));
    // An error is said plainly, and may take two lines (kit.css): the core's own words, which were cut to one line
    // and often said nothing a person could act on, stay in its tip, on hover and on focus (UX-AUDIT 1.6).
    const said = error && text ? plain(text) : text || "";
    target.textContent = said;
    target.classList.toggle("err", !!(text && error));
    target.classList.add("kit-said");
    if (error && text) {
      target.title = said === text ? text : `${said}\n(${text})`;
      target.tabIndex = 0;
      if (!target.hasAttribute("role")) target.setAttribute("role", "status");
    } else {
      target.removeAttribute("title");
      target.removeAttribute("tabindex");
    }
    if (text && !error && ms) sayTimers.set(target, setTimeout(() => { if (target.textContent === text) target.textContent = ""; }, ms));
  }
  /*
   * The errors that come up most, in words a person can act on. Everything a page asks goes through `core` above, so
   * what fails is one of a few: no bridge or no answer (the core not running, or the web offline), the core's bare
   * status, or its own sentence — which is kept when it is one, as it says what went wrong better than this could.
   */
  const PLAIN = [
    [/^(Not connected|The core did not answer|Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|The network connection was lost\.?|the core is not answering)$/i,
      "Talaris's core is not answering. Try again in a moment"],
    [/^The core answered 401$|^The core answered 403$/, "Not signed in here any more. Sign in again"],
    [/^The core answered 404$|^not found$/i, "That is not there any more: it was deleted or moved"],
    [/^The core answered 409$|^conflict$/i, "It changed somewhere else meanwhile. Look again, then try once more"],
    [/^The core answered 413$/, "That is too large to send"],
    [/^The core answered 5\d\d$/, "The core could not do that just now. Try again"],
  ];
  /** An error's words, plain: one of the common ones said for a person, or the core's own sentence as it is. */
  function plain(text) {
    const t = String(text || "").trim().replace(/^Error:\s*/, "");
    for (const [re, said] of PLAIN) if (re.test(t)) return said;
    return t;
  }
  /** A list drawn again where it was scrolled to: what `draw` does to `box`, without sending it back to the top. */
  function keepScroll(box, draw) { const top = box ? box.scrollTop : 0; const out = draw(); if (box && top) box.scrollTop = top; return out; }
  /** The fold mark, one way: a small ▾, turned to point along when what it folds is shut (kit.css). */
  const caret = (open) => el("span", { class: "kit-caret" + (open ? "" : " shut") }, "▾");
  /** An empty list said one way: "Nothing here yet", "Nothing matches" — sentence case, no stop. */
  const empty = (text) => el("div", { class: "kit-empty" }, String(text).replace(/\.$/, ""));

  /**
   * Where a page is, carried between it as a panel and as a window (overlay.py, _carry): `get()` says it (anything
   * JSON), `go(place)` goes there. A place handed over before the page can act (its bridge not there yet) is held, and
   * gone to when the page says it is ready — the answer's `ready()`.
   */
  function place(get, go) {
    let ready = false, held = null;
    window.talarisPlace = get;
    window.talarisGoTo = (p) => { if (ready) go(p); else held = p; };
    return { ready() { ready = true; if (held) { const p = held; held = null; go(p); } } };
  }

  // ---------------------------------------------------------------- links in words

  /** The web addresses in a text, as written (a meeting's link in its place, say): each once, in order. */
  const URL_RE = () => /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;
  function links(text) { return [...new Set(String(text || "").match(URL_RE()) || [])]; }
  /** A text with its web addresses pressable: each opens with `open(url)` (the desktop's browser); the rest as words. */
  function linked(text, open, cls = "") {
    const span = document.createElement("span");
    if (cls) span.className = cls;
    const t = String(text || "");
    let at = 0;
    for (const m of t.matchAll(URL_RE())) {
      if (m.index > at) span.append(t.slice(at, m.index));
      const a = document.createElement("a");
      a.href = m[0];
      a.textContent = m[0];
      a.className = "kit-link";
      a.title = `Open ${m[0]}`;
      a.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); open(m[0]); });
      span.append(a);
      at = m.index + m[0].length;
    }
    if (at < t.length) span.append(t.slice(at));
    return span;
  }
  /** What a link is, in a word or two for its button: the meeting service it is, or its site. */
  function linkName(url) {
    let host = "";
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { return "Open link"; }
    if (/(^|\.)zoom\.(us|com)$/.test(host)) return "Join Zoom";
    if (host === "meet.google.com") return "Join Meet";
    if (/(^|\.)teams\.(microsoft|live)\.com$/.test(host)) return "Join Teams";
    if (/(^|\.)webex\.com$/.test(host)) return "Join Webex";
    return `Open ${host}`;
  }

  // ---------------------------------------------------------------- undo (UX-AUDIT 1.5)
  //
  // A delete, an archive, a merge: shown done at once, and done for real only when its notice has gone — eight
  // seconds with Undo on it, or sooner if the page goes (closed, unloaded, put out of sight on a phone). So what the
  // core cannot take back (a person deleted, a collection, a merge) can still be, for those seconds. `hide` is what
  // the page shows meanwhile (the thing gone); `undo` puts it back on show; `act` is the act itself, run once.
  const UNDO_MS = 8000;
  const undoing = [];
  let undoBox = null;
  function undoable({ text, act, hide, undo, failed, ms = UNDO_MS }) {
    const job = { done: false, timer: 0, note: null };
    const end = () => { job.done = true; clearTimeout(job.timer); const i = undoing.indexOf(job); if (i >= 0) undoing.splice(i, 1); job.note?.remove(); };
    job.run = () => {
      if (job.done) return;
      end();
      Promise.resolve().then(act).catch((e) => { if (failed) failed(e); else console.error(e); if (undo) undo(); });
    };
    job.cancel = () => {
      if (job.done) return;
      end();
      try { if (undo) undo(); } catch (e) { console.error(e); }
    };
    if (!undoBox || !undoBox.isConnected) {
      undoBox = el("div", { class: "kit-undo-box", role: "status", "aria-live": "polite" });
      document.body.append(undoBox);
    }
    job.note = el("div", { class: "kit-undo" }, el("span", { class: "kit-undo-text" }, text),
      el("button", { class: "t-btn", onclick: job.cancel, title: "Ctrl+Z" }, "Undo"));
    undoBox.append(job.note);
    try { if (hide) hide(); } catch (e) { console.error(e); }
    job.timer = setTimeout(job.run, ms);
    undoing.push(job);
    return job;
  }
  const flushUndo = () => { for (const j of [...undoing]) j.run(); };
  addEventListener("pagehide", flushUndo);
  addEventListener("beforeunload", flushUndo);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && window.TALARIS_WEB) flushUndo(); });
  // Ctrl+Z, outside a field: the latest taken back.
  document.addEventListener("keydown", (e) => {
    if (!undoing.length || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    undoing[undoing.length - 1].cancel();
  }, true);

  /**
   * A tag added as a project is (task cards' +): a small search over the tags in use, the most used first, those it
   * has already left out; what is typed and not yet a tag offered as a new one. `all()` answers the tags in use
   * (the core's /tags: [{tag, count}]); `add(tag)` is told the one chosen. Enter takes the first offered.
   */
  function pickTag(anchor, { have = [], all, add }) {
    if (openedBy() === anchor) { popAway(); return; }
    const find = searchBox(el("input", { type: "search", class: "kit-filter", placeholder: "Tag", spellcheck: "false", autocomplete: "off" }));
    const list = el("div", { class: "menu-list" });
    let known = [];
    const clean = (t) => String(t).trim().replace(/^#+/, "").replace(/[\s,]+/g, "-").replace(/-+$/, "");
    const offered = () => {
      const q = clean(find.value);
      const out = known.filter((k) => !have.includes(k.tag) && matches(q, k.tag)).slice(0, 30).map((k) => ({ tag: k.tag, count: k.count }));
      if (q && !have.includes(q) && !known.some((k) => k.tag.toLowerCase() === q.toLowerCase())) out.unshift({ tag: q, fresh: true });
      return out;
    };
    const take = (t) => { popAway(); add(t); };
    const draw = () => {
      const items = offered();
      list.replaceChildren(...(items.length ? items.map((x) => el("button", { class: "menu-item", onclick: (e) => { e.stopPropagation(); take(x.tag); } },
        x.fresh ? `Add #${x.tag}` : `#${x.tag}`, x.count ? el("span", { class: "n", style: "margin-left:auto;color:var(--muted)" }, String(x.count)) : ""))
        : [el("div", { class: "menu-item", style: "color:var(--muted);pointer-events:none" }, find.value ? "Nothing like it" : "Type a tag")]));
    };
    find.addEventListener("input", draw);
    find.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const first = offered()[0]; if (first) take(first.tag); } });
    Promise.resolve(all ? all() : []).then((got) => { known = Array.isArray(got) ? got : []; draw(); }).catch(() => draw());
    draw();
    pop(anchor, el("div", {}, find, list));
    setTimeout(() => find.focus(), 0);
  }

  // ------------------------------------------------------------ a long press is a right-click

  /*
   * A finger or a pen held still is a right-click, where it is held: the same menus a mouse's right button opens
   * (the sidebars' rows, a card, a task). Chromium does this itself, so the desktop's windows and Android do; Safari
   * on an iPad or an iPhone does not, so it is done here, there only — done twice, a menu would open and shut.
   *
   * - Not in a field or the editor: a long press there is the system's, to put the caret and choose words.
   * - Held, and still: moved more than a few pixels it was a scroll or a drag, and nothing is opened.
   * - Taken: when something opens a menu for it (its default prevented, as every menu here does), the words the
   *   press began to choose are let go and the lift is no tap; when nothing does, Safari's own long press goes on.
   * - A row that can be dragged (`draggable`) is picked up at 350 ms: still held at 500 it is a right-click instead,
   *   and put down; moved before then, it is carried as before.
   */
  const LONG_PRESS_MS = 500;
  const UA = navigator.userAgent;
  const needsLongPress = /AppleWebKit/.test(UA) && !/Chrome|Chromium|Android/.test(UA) && navigator.maxTouchPoints > 0;
  if (needsLongPress) {
    let press = null;
    const forget = () => { if (press) clearTimeout(press.timer); press = null; };
    addEventListener("pointerdown", (e) => {
      forget();
      if (e.pointerType === "mouse" || !e.isPrimary) return;
      const t = e.target;
      if (!(t instanceof Element) || t.closest("input, textarea, select, [contenteditable=''], [contenteditable=true], .cm-editor, iframe")) return;
      const at = { x: e.clientX, y: e.clientY, id: e.pointerId };
      press = { ...at, timer: setTimeout(() => {
        press = null;
        const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, screenX: e.screenX, screenY: e.screenY, button: 2, buttons: 2 });
        // What is under the finger now: a row pressed may be drawn again, and what was pressed then gone from the page.
        const under = document.elementFromPoint(at.x, at.y);
        (under && under !== document.documentElement && !under.closest("iframe") ? under : t).dispatchEvent(menu);
        if (!menu.defaultPrevented) return;
        // A drag picked up by the hold, put down: it was a right-click (draggable's `up`).
        dispatchEvent(new PointerEvent("pointercancel", { pointerId: at.id, bubbles: true }));
        try { getSelection().removeAllRanges(); } catch { /* none */ }
        // The lift of this finger is no tap; the next press (on the menu, say) is one.
        const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
        const done = () => { removeEventListener("click", swallow, true); removeEventListener("pointerdown", done, true); };
        addEventListener("click", swallow, true);
        addEventListener("pointerdown", done, true);
        setTimeout(done, 1500);
      }, LONG_PRESS_MS) };
    }, true);
    addEventListener("pointermove", (e) => {
      if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) forget();
    }, true);
    addEventListener("pointerup", forget, true);
    // Not a pointercancel: Safari sends one as its own long press begins, at about the time this one is due. A
    // scroll is told by the scroll, and a lift by the lift.
    addEventListener("scroll", forget, true);
  }

  return {
    pickTag,
    undoable, UNDO_MS,
    links, linked, linkName,
    place, el, seg, store, setClock, clock, hour, minutes, day, fullDay, dayName, monthName, range, relDay, ago, stamp, future, left, month, startOfDay, addDays, sameDay, isoDay, weekDay, weekLetters, startOfWeek,
    parseDay, parseTime, quickTask, pop, popAway, isOpen, openedBy, menu, choice, monthPicker, timeList, DAY_CHIPS,
    onClock, fromClock, core, draggable, dropZone, halves, carried, twice, taskMenu, ask, asking, unask, ASK_MS, fold, matches, rank, searchBox, listNav, debounce, SEARCH_MS, say, plain, empty, caret, keepScroll,
  };
})();
// On `window` too: a `const` is not, and surface.js (the link menu, the clock) asks for `window.Kit`.
window.Kit = Kit;

// What the kit's controls are, said to what reads a page aloud (UX-AUDIT 3.1): a switch is a switch, on or off by its
// `on`; a segmented control is a group of radio buttons, the one `on` checked. Kept as pages redraw them.
(() => {
  const mark = (root) => {
    for (const sw of root.querySelectorAll ? root.querySelectorAll("button.switch") : []) {
      if (sw.getAttribute("role") !== "switch") sw.setAttribute("role", "switch");
      const on = String(sw.classList.contains("on"));
      if (sw.getAttribute("aria-checked") !== on) sw.setAttribute("aria-checked", on);
    }
    for (const seg of root.querySelectorAll ? root.querySelectorAll(".seg") : []) {
      if (seg.getAttribute("role") !== "radiogroup") seg.setAttribute("role", "radiogroup");
      for (const b of seg.querySelectorAll(":scope > button")) {
        if (b.getAttribute("role") !== "radio") b.setAttribute("role", "radio");
        const on = String(b.classList.contains("on"));
        if (b.getAttribute("aria-checked") !== on) b.setAttribute("aria-checked", on);
      }
    }
  };
  const start = () => {
    mark(document);
    // At most once a frame, however busily a page redraws.
    let soon = 0;
    new MutationObserver(() => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; mark(document); }); })
      .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  };
  if (document.body) start(); else addEventListener("DOMContentLoaded", start);
})();
