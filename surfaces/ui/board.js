// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
"use strict";

/*
 * A board of widgets (the desktop display's, deskclock.html; the desktop's next): each widget a box on a grid of
 * GRID × GRID over the whole screen, so a layout holds on a screen of any size, and its text grows and shrinks with
 * its box (container units: what a widget says is sized to it, not to the screen).
 *
 * A widget: `{id, kind, x, y, w, h, style, opts}` — x, y, w, h in grid cells, style "bare" (on the picture) or "card"
 * (on a quiet glass), opts its kind's own.
 *
 * **Arranging** (`arrange(true)`): every widget wears an outline, is moved by dragging it, sized by its corner, and
 * has a ⋯ menu (its options, its style, Remove); a bar at the top adds one, and saves (Done) or drops (Cancel) the
 * changes. Nothing is kept until Done (`onSave`).
 */
const Board = (() => {
  const GRID = 24;
  const el = (...a) => Kit.el(...a);
  const pad = (n) => String(n).padStart(2, "0");

  // ------------------------------------------------------------------ the kinds

  const KINDS = {
    clock: { name: "Clock", size: [14, 7], style: "bare", opts: { face: "digital", seconds: false, blink: true }, draw: drawClock, menu: clockMenu },
    date: { name: "Date", size: [12, 2], style: "bare", opts: { year: false }, draw: drawDate, menu: dateMenu },
    weather: { name: "Weather", size: [8, 4], style: "card", opts: { show: "today" }, draw: drawWeather, menu: weatherMenu },
    events: { name: "Calendar", size: [9, 5], style: "card", opts: { count: 3, view: "list" }, draw: drawEvents, menu: eventsMenu },
    health: { name: "Health", size: [5, 4], style: "card", opts: { metric: "steps" }, draw: drawHealth, menu: healthMenu },
    tasks: { name: "Tasks", size: [9, 7], style: "card", opts: { when: "today", list: "", project: "", limit: 20 }, draw: drawTasks, menu: tasksMenu },
    library: { name: "Library", size: [8, 9], style: "card", opts: { where: "here", folder: "", list: "", type: "", sort: "date", limit: 30, view: "list" }, draw: drawLibrary, menu: libraryMenu },
  };
  /** What + Add offers: each kind, and each health reading as its own widget. */
  const ADDS = [["Clock", "clock"], ["Date", "date"], ["Weather", "weather"], ["Calendar", "events"], ["Tasks", "tasks"], ["Library", "library"],
    "sep", ["Steps", "health", { metric: "steps" }], ["Sleep", "health", { metric: "sleep" }],
    ["Heart rate", "health", { metric: "heart" }], ["Measures", "health", { metric: "measures" }]];

  // The analog face's marks: sixty, every fifth a longer one.
  const TICKS = Array.from({ length: 60 }, (_, i) => {
    const a = (i * 6 * Math.PI) / 180, long = i % 5 === 0, r1 = long ? 84 : 89, r2 = 94;
    const x = (r) => (100 + r * Math.sin(a)).toFixed(2), y = (r) => (100 - r * Math.cos(a)).toFixed(2);
    return `<line class="tick${long ? " hour" : ""}" x1="${x(r1)}" y1="${y(r1)}" x2="${x(r2)}" y2="${y(r2)}"/>`;
  }).join("");

  function drawClock(box, w) {
    if (w.opts.face === "analog") {
      box.innerHTML = `<svg class="b-analog" viewBox="0 0 200 200"><g>${TICKS}</g><line class="h" x1="100" y1="100" x2="100" y2="52"/>`
        + `<line class="m" x1="100" y1="100" x2="100" y2="30"/><line class="s" x1="100" y1="112" x2="100" y2="22"/>`
        + `<circle class="hub" cx="100" cy="100" r="4.5"/></svg>`;
    } else {
      box.append(el("div", { class: "b-digital" + (w.opts.seconds ? " with-s" : "") },
        el("span", { class: "hm" }, el("span", { class: "hh" }), el("span", { class: "colon" }, ":"), el("span", { class: "mm" })),
        el("span", { class: "side" }, el("span", { class: "ss" }), el("span", { class: "ampm" }))));
    }
  }

  function tickClock(box, w, data, now) {
    const h = now.getHours(), m = now.getMinutes(), sec = now.getSeconds();
    if (w.opts.face === "analog") {
      const turn = (sel, deg) => box.querySelector(sel)?.setAttribute("transform", `rotate(${deg} 100 100)`);
      turn(".h", ((h % 12) + m / 60) * 30);
      turn(".m", (m + sec / 60) * 6);
      turn(".s", sec * 6);
      const s = box.querySelector(".s");
      if (s) s.style.display = w.opts.seconds ? "" : "none";
      return;
    }
    const twelve = (data.clock || {}).hours !== "24";
    const set = (sel, t) => { const n = box.querySelector(sel); if (n && n.textContent !== t) n.textContent = t; };
    set(".hh", twelve ? String(h % 12 || 12) : pad(h));
    set(".mm", pad(m));
    set(".ss", w.opts.seconds ? pad(sec) : "");
    set(".ampm", twelve ? (h < 12 ? "AM" : "PM") : "");
    box.querySelector(".colon")?.classList.toggle("off", !!w.opts.blink && sec % 2 === 1);
  }

  function drawDate(box) { box.append(el("div", { class: "b-date" })); }
  function tickDate(box, w, _data, now) {
    const n = box.querySelector(".b-date");
    const t = Kit.day(now, { weekday: "long", month: "long", year: !!w.opts.year });
    if (n && n.textContent !== t) n.textContent = t;
  }

  function drawWeather(box, w, data) {
    const f = data.weather;
    if (!f) { box.append(el("div", { class: "b-note" }, data.weatherError || "Weather is on its way")); return; }
    if (w.opts.show === "days") {
      box.append(el("div", { class: "b-days" }, ...(f.days || []).slice(0, 5).map((x, i) => {
        const day = new Date(`${x.at}T12:00`);
        const col = el("div", { class: "b-day" }, el("span", {}, i === 0 ? "Today" : Kit.dayName(day)));
        col.insertAdjacentHTML("beforeend", Icons.sky(x.icon, true));
        col.append(el("span", {}, `${x.hi}°`, el("span", { class: "lo" }, `${x.lo}°`)));
        return col;
      })));
      return;
    }
    const now = f.now || {}, today = (f.days || [])[0];
    const row = el("div", { class: "b-now" });
    row.insertAdjacentHTML("beforeend", Icons.sky(now.icon, now.day));
    row.append(el("span", { class: "t" }, `${now.temp ?? ""}${f.unit || ""}`),
      el("span", { class: "s" }, el("span", {}, now.sky || ""),
        today ? el("span", {}, `${today.hi}°`, el("span", { class: "lo" }, `${today.lo}°`)) : ""));
    box.append(row);
  }

  /**
   * Today as a day planner: the hours down the left (8 to 6, or wider for an event outside them), each event a block
   * as tall as it lasts, side by side where they overlap, all-day ones above, a line at now; scrolled to now.
   */
  /** Each agenda's day, as days from today, by widget (stepped by its arrows; not kept). */
  const agendaDay = {};
  /** The calendar's days, by day and date ("Fri, Dec 25"), near or far: never "Today" or "Tomorrow". */
  const dayLabel = (at) => Kit.day(new Date(at), { weekday: "short", month: "short", year: false });
  function drawAgenda(box, w, data) {
    const shift = agendaDay[w.id] || 0;
    const day = Kit.addDays(Kit.startOfDay(new Date()), shift);
    const H = 3600000, day0 = day.getTime(), day1 = Kit.addDays(day, 1).getTime(), now = Math.floor(Date.now() / 60000) * 60000;
    // A day beyond what was read (paged far): asked for, and drawn as it comes.
    const had = (data.spanFrom && day0 >= data.spanFrom && day1 <= data.spanTo) || (data.daysHad || []).includes(day0);
    if (!had && boardWantDay) boardWantDay(day0);
    const list = (data.span || []).filter((e) => e.start < day1 && e.end > day0);
    const timed = list.filter((e) => !e.allDay).map((e) => ({ ...e, s: Math.max(e.start, day0), e2: Math.min(e.end || e.start + H / 2, day1) }))
      .sort((a, b) => a.s - b.s || b.e2 - a.e2);
    const allDay = list.filter((e) => e.allDay);
    // The whole day, midnight to midnight; scrolled to now, or the first event, or the morning.
    const from = 0, to = 24;
    const span = (to - from) * H, at = (t) => ((t - day0 - from * H) / span) * 100;
    // Columns where events overlap: each in the first column free at its start, a cluster as wide as its most.
    const cols = [];
    let cluster = [], clusterEnd = 0;
    const settle = () => { const n = Math.max(...cluster.map((e) => e.col)) + 1; for (const e of cluster) e.of = n; cluster = []; };
    for (const e of timed) {
      if (cluster.length && e.s >= clusterEnd) { settle(); cols.length = 0; }
      let c = cols.findIndex((end) => end <= e.s);
      if (c < 0) { c = cols.length; cols.push(0); }
      cols[c] = e.e2;
      e.col = c;
      cluster.push(e);
      clusterEnd = Math.max(clusterEnd, e.e2);
    }
    if (cluster.length) settle();
    const grid = el("div", { class: "ag-grid", style: `--hours:${to - from}` });
    for (let h = from; h <= to; h++) {
      const label = Kit.clock(day0 + h * H).replace(":00", "");
      grid.append(el("div", { class: "ag-hour", style: `top:${((h - from) / (to - from)) * 100}%` }, el("span", {}, h < to ? label : "")));
    }
    for (const e of timed) {
      const block = el("div", { class: "ag-ev" + (e.e2 <= now ? " past" : "") + (e.e2 - e.s < 50 * 60000 ? " short" : ""), "data-event": JSON.stringify([e.calendar || "", e.uid || "", String(e.start)]),
        style: `top:${at(e.s)}%;height:${Math.max(at(e.e2) - at(e.s), 1.5)}%;left:calc(var(--gutter) + (100% - var(--gutter)) * ${e.col / e.of});`
          + `width:calc((100% - var(--gutter)) / ${e.of} - 2px)`, title: `${Kit.clock(e.start)} – ${Kit.clock(e.end)}  ${e.title || ""}` },
        el("span", { class: "t" }, e.title || "Busy"), el("span", { class: "when" }, Kit.clock(e.start)));
      if (e.color) block.style.setProperty("--c", e.color);
      grid.append(block);
    }
    if (now >= day0 + from * H && now <= day0 + to * H) grid.append(el("div", { class: "ag-now", style: `top:${at(now)}%` }));
    const scroller = el("div", { class: "b-scroll ag-scroll" }, grid);
    const count = !had ? "…" : list.length ? `${list.length} event${list.length === 1 ? "" : "s"}` : "nothing on";
    // Stepped a day at a time on a board that is used (the desktop's), a week either way; the date back to today.
    // Talaris's own chevrons (icons.js), centered as a glyph never quite is.
    const step = (n, label, off) => {
      const b = el("button", { class: "ag-step", "data-day-step": String(n), "data-widget": w.id, title: label, disabled: off ? "" : null });
      b.innerHTML = n < 0 ? Icons.prev() : Icons.next();
      return b;
    };
    const head = el("div", { class: "head ag-head" },
      ...(boardInteractive ? [step(-1, "The day before", false)] : []),
      el("span", { class: "ag-day", "data-day-step": "0", "data-widget": w.id, title: shift ? "Back to today" : "" }, `${dayLabel(day)} · ${count}`),
      ...(boardInteractive ? [step(1, "The day after", false)] : []));
    const top = allDay.length ? el("div", { class: "ag-allday" }, ...allDay.map((e) => {
      const chip = el("span", { class: "chip", "data-event": JSON.stringify([e.calendar || "", e.uid || "", String(e.start)]) }, e.title || "Busy");
      if (e.color) chip.style.setProperty("--c", e.color);
      return chip;
    })) : "";
    box.append(el("div", { class: "b-list b-agenda" }, head, top, scroller));
    // Scrolled so the line at now (or the first event) sits in the middle — unless it was scrolled by hand, that day
    // still on it. As it is put on the board (`draw`), before it is ever seen: a frame later, it showed midnight first.
    scroller.dataset.scene = String(day0);
    scroller.settle = (was) => {
      const mark = now >= day0 && now < day1 ? at(now) : timed.length ? at(timed[0].s) : at(day0 + 8 * H);
      scroller.scrollTop = Math.max(0, (mark / 100) * grid.offsetHeight - scroller.clientHeight / 2);
      scroller.setTo = scroller.scrollTop;
      if (was && Math.abs(was.scrollTop - was.setTo) > 2) scroller.scrollTop = was.scrollTop;
    };
  }

  function drawEvents(box, w, data) {
    if (w.opts.view === "agenda") { drawAgenda(box, w, data); return; }
    const list = (data.events || []).slice(0, Number(w.opts.count) || 3);
    const wrap = el("div", { class: "b-ev b-scroll" });
    if (!list.length) wrap.append(el("span", { class: "none" }, "Nothing coming up"));
    for (const e of list) {
      const started = e.start <= Date.now();
      const when = e.allDay ? `${dayLabel(e.start)} · All day` : `${started ? "Now" : dayLabel(e.start)} · ${Kit.clock(e.start)}`;
      const row = el("div", { class: "row", "data-event": JSON.stringify([e.calendar || "", e.uid || "", String(e.start)]) },
        el("span", { class: "dot" }), el("span", { class: "when" }, when), el("span", { class: "what" }, e.title || "Busy"));
      if (e.color) row.querySelector(".dot").style.setProperty("--c", e.color);
      wrap.append(row);
    }
    box.append(el("div", { class: "b-list" }, wrap));
  }

  // Health (fitness.ts, healthToday; gut.ts): one reading a widget, a large figure with what it is and a line more.
  const METRICS = { steps: "Steps", sleep: "Sleep", heart: "Heart rate", measures: "Measures" };
  function stepGoal(profile) {
    const age = profile && profile.birthYear ? new Date().getFullYear() - Number(profile.birthYear) : null;
    return age === null ? 8000 : age >= 60 ? 7000 : 9000; // as the Health panel goes by (health-view.js, rangesFor)
  }
  const hm = (min) => `${Math.floor(min / 60)}h ${pad(Math.round(min % 60))}m`;
  function drawHealth(box, w, data) {
    const h = data.health;
    const stat = (value, label, more = "", cls = "") => el("div", { class: `b-stat ${cls}` },
      el("span", { class: "v" }, value), el("span", { class: "l" }, label), el("span", { class: "x" }, more));
    if (w.opts.metric === "measures") {
      const g = data.gut || {};
      const left = ["outcome", "energy", "mood", "effort"].filter((k) => g[k] == null).length;
      box.append(stat(left ? `${left}` : "✓", "Measures", left ? "to fill today" : "all in today", left ? "warn" : "good"));
      return;
    }
    if (!h || !h.connected) { box.append(stat("–", METRICS[w.opts.metric] || "Health", h ? "not connected" : "")); return; }
    if (w.opts.metric === "sleep") {
      const s = h.sleep;
      if (!s || !s.asleep) { box.append(stat("–", "Sleep", "none recorded")); return; }
      box.append(stat(hm(s.asleep), "Sleep", s.start && s.end ? `${Kit.clock(Date.parse(s.start))} – ${Kit.clock(Date.parse(s.end))}` : ""));
    } else if (w.opts.metric === "heart") {
      const now = h.heartRate && h.heartRate.bpm;
      box.append(stat(h.restingHeartRate ? String(h.restingHeartRate) : "–", "Resting bpm", now ? `${now} now` : ""));
    } else {
      const goal = stepGoal(h.profile), n = Number(h.steps || 0);
      const node = stat(n.toLocaleString(), "Steps", n >= goal ? `goal of ${goal.toLocaleString()} met` : `${(goal - n).toLocaleString()} to go`, n >= goal ? "good" : "");
      node.append(el("span", { class: "bar" }, el("span", { style: `width:${Math.min(100, (n / goal) * 100)}%` })));
      box.append(node);
    }
  }

  // Tasks: a question of the core (deskclock.py, read_more) — a list, or when, project and tag — its answer by widget.
  const WHENS = [["today", "Due today and overdue"], ["overdue", "Overdue"], ["tomorrow", "Due by tomorrow"], ["week", "Due this week"],
    ["available", "Available now"], ["", "All open"]];
  function tasksTitle(w, data) {
    const ch = data.choices || {};
    if (w.opts.list) return (ch.lists || []).find((l) => l.id === w.opts.list)?.title || "List";
    const when = (WHENS.find(([k]) => k === (w.opts.when ?? "today")) || WHENS[0])[1];
    const p = w.opts.project ? (ch.projects || []).find((x) => x.id === w.opts.project)?.title : "";
    return p ? `${p} · ${when}` : when;
  }
  function dueWord(t) {
    if (!t.due) return "";
    const d = new Date(`${t.due}T12:00`), today = Kit.startOfDay(new Date());
    if (t.overdue) return Kit.sameDay(d, Kit.addDays(today, -1)) ? "Yesterday" : Kit.day(d, { month: "short", year: false });
    if (Kit.sameDay(d, today)) return "Today";
    if (Kit.sameDay(d, Kit.addDays(today, 1))) return "Tomorrow";
    return Kit.dayName(d);
  }
  function drawTasks(box, w, data) {
    const list = ((data.tasks || {})[w.id] || []).slice(0, Number(w.opts.limit) || 20);
    const rows = el("div", { class: "b-scroll" });
    if (!list.length) rows.append(el("span", { class: "none" }, data.tasks ? "Nothing here" : "…"));
    for (const t of list) {
      rows.append(el("div", { class: "row" + (t.overdue ? " late" : ""), "data-task": t.id || "" }, el("span", { class: "box", title: "Done" }),
        el("span", { class: "what" }, t.title || "Untitled"), el("span", { class: "when" }, dueWord(t))));
    }
    box.append(el("div", { class: "b-list b-tasks" }, el("div", { class: "head" }, tasksTitle(w, data)), rows));
  }

  // Library: things as the Library has them (/files) — this desktop's project, one project or all, a collection, a kind.
  const LIB_TYPES = [["", "Everything"], ["document", "Documents and pages"], ["canvas", "Canvases"], ["conversation", "Conversations"],
    ["pdf", "PDFs"], ["image", "Pictures"], ["spreadsheet", "Spreadsheets"], ["presentation", "Presentations"], ["code", "Code"], ["bookmark", "Bookmarks"]];
  const TYPE_MARK = { document: "Doc", canvas: "Canvas", conversation: "Talk", pdf: "PDF", image: "Pic", spreadsheet: "Sheet", presentation: "Slides", code: "Code", folder: "Folder", other: "File" };
  const VIEWS = [["list", "List"], ["icons", "Icons"], ["masonry", "Masonry"]];
  const picOf = (r) => `talaris-ui://pic/?key=${encodeURIComponent(r.key)}`;
  function libraryTitle(w, data) {
    const ch = data.choices || {};
    if (w.opts.list) return (ch.collections || []).find((l) => l.id === w.opts.list)?.title || "Collection";
    if (w.opts.where === "folder" && w.opts.folder) return w.opts.folder.split("/").filter(Boolean).pop() || w.opts.folder;
    const kind = (LIB_TYPES.find(([k]) => k === (w.opts.type || "")) || LIB_TYPES[0])[1];
    const where = w.opts.where === "all" ? "Library" : w.opts.where === "here" || !w.opts.where ? (data.here && data.here.name) || "This project"
      : (ch.places || []).find((p) => p.id === w.opts.where)?.title || "Project";
    const what = kind === "Everything" ? (w.opts.files ? "Files" : "") : kind;
    return what ? `${where} · ${what}` : where;
  }
  /** The mark on a linked file (a shortcut: a file kept elsewhere, shown in the project): a small arrow out. */
  const LINK_MARK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M6.5 4H4.5A1.5 1.5 0 0 0 3 5.5v6A1.5 1.5 0 0 0 4.5 13h6a1.5 1.5 0 0 0 1.5-1.5v-2"/><path d="M9 3h4v4M13 3 7.5 8.5"/></svg>';
  const linkMark = () => { const m = el("span", { class: "link-mark", title: "A link: the file is kept elsewhere" }); m.innerHTML = LINK_MARK; return m; };

  /** A thing's face for the icon and masonry views: its picture if it is one, else its kind, large. */
  function face(r, cls) {
    if (r.pic) return el("img", { class: cls, src: picOf(r), loading: "lazy", alt: "", draggable: "false" });
    return el("span", { class: `${cls} glyph t-${r.type || "other"}` }, TYPE_MARK[r.type] || "File");
  }
  /** What an empty Library widget says: whose it is, and what it has none of ("Coding has no files"). */
  function emptyLibrary(w, data) {
    if (w.opts.where === "folder") return "This folder is empty";
    if (w.opts.list) return "Nothing in this collection";
    const ch = data.choices || {};
    const name = w.opts.where === "all" ? "The Library" : !w.opts.where || w.opts.where === "here" ? (data.here && data.here.name) || "This project"
      : (ch.places || []).find((p) => p.id === w.opts.where)?.title || "This project";
    const kind = (LIB_TYPES.find(([k]) => k === (w.opts.type || "")) || LIB_TYPES[0])[1].toLowerCase();
    const what = kind !== "everything" ? kind : w.opts.files ? "files" : "";
    return what ? `${name} has no ${what}` : `${name} has nothing in it`;
  }
  /** A Library widget's orders: by when changed (newest or oldest first), by name (A to Z or back), by kind. */
  const SORTS = [["date", "Newest first"], ["date-asc", "Oldest first"], ["name", "Name, A to Z"], ["name-desc", "Name, Z to A"], ["kind", "Kind"]];
  const byName = (a, b) => (a.name || "").localeCompare(b.name || "", undefined, { numeric: true, sensitivity: "base" });
  function sorted(list, sort) {
    const out = [...list];
    if (sort === "name") out.sort(byName);
    else if (sort === "name-desc") out.sort((a, b) => byName(b, a));
    else if (sort === "kind") out.sort((a, b) => (a.type || "").localeCompare(b.type || "") || byName(a, b));
    else if (sort === "date-asc") out.sort((a, b) => (a.mtime || "").localeCompare(b.mtime || ""));
    else out.sort((a, b) => (b.mtime || "").localeCompare(a.mtime || ""));
    return out;
  }

  /** Whether a Library widget shows whichever project this desktop is; and whether that project's things are still being read. */
  const ofHere = (w) => w.kind === "library" && !w.opts.list && (!w.opts.where || w.opts.where === "here");
  const awaited = (w, data) => ofHere(w) && !!data.here && data.libraryHere != null && data.libraryHere !== data.here.id;

  /** Each Library widget's folder being looked in (icon view, on a board that is used), by widget; not kept. */
  const libDir = {};
  const fileTypeIcon = (r) => {
    const ext = r.type !== "folder" && /\.([A-Za-z0-9]{1,12})$/.test(r.name || "") ? RegExp.$1.toLowerCase() : "";
    return `talaris-ui://filetype/?ext=${ext}&kind=${encodeURIComponent(r.type || "")}`;
  };
  function drawLibrary(box, w, data) {
    const all = sorted((data.library || {})[w.id] || [], w.opts.sort || "date");
    const view = w.opts.view || "list";
    // Icon view on the desktop is a folder at a time, as a file manager's window: its folders first, then its files.
    const browse = view === "icons" && boardInteractive;
    const cwd = browse ? libDir[w.id] || "" : "";
    let list = all, folders = [];
    if (browse) {
      const inside = (d) => (cwd ? d.startsWith(`${cwd}/`) : !!d);
      folders = [...new Set(all.filter((r) => inside(r.dir || "")).map((r) => (r.dir || "").slice(cwd ? cwd.length + 1 : 0).split("/")[0]))]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }) * (w.opts.sort === "name-desc" ? -1 : 1));
      list = all.filter((r) => (r.dir || "") === cwd);
    }
    // Its place kept as it is drawn again, while it is still the same things looked at the same way (`draw`).
    const rows = el("div", { class: `b-scroll v-${view} size-${w.opts.iconSize || "large"}`,
      "data-scene": [ofHere(w) ? data.here && data.here.id : w.opts.list || w.opts.where, w.opts.folder, w.opts.type, view, w.opts.sort, cwd].join("|") });
    // Nothing there: a grey folder, struck through, in the middle; no words. Still being read: nothing.
    if (!list.length && !folders.length && data.library && !awaited(w, data)) {
      const none = el("div", { class: "lib-empty", title: emptyLibrary(w, data) });
      none.innerHTML = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M6 14a3 3 0 0 1 3-3h9l4 4h17a3 3 0 0 1 3 3v17a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z"/><path d="M8 40 40 8"/></svg>';
      rows.append(none);
    }
    for (const f of folders) {
      // A folder of links (everything in it, at any depth, linked in from elsewhere) wears the mark too.
      const dir = cwd ? `${cwd}/${f}` : f;
      const under = all.filter((r) => (r.dir || "") === dir || (r.dir || "").startsWith(`${dir}/`));
      const linked = under.length > 0 && under.every((r) => r.linked);
      rows.append(el("div", { class: "tile folder", "data-lib-dir": dir, "data-widget": w.id, title: f },
        el("span", { class: "fwrap" }, el("img", { class: "ficon", src: "talaris-ui://filetype/?ext=&kind=folder", alt: "", draggable: "false" }), linked ? linkMark() : ""),
        el("span", { class: "what" }, f)));
    }
    for (const r of list) {
      const when = r.mtime ? Kit.day(new Date(r.mtime), { month: "short", year: new Date(r.mtime).getFullYear() !== new Date().getFullYear() }) : "";
      if (view === "icons") {
        // The icon theme's icon for its type (a PDF's, a spreadsheet's, a folder's), as a file manager shows it.
        rows.append(el("div", { class: "tile", "data-thing": r.key || "", "data-file": r.file ? "1" : "", "data-place": r.place ? JSON.stringify(r.place) : "", title: r.name },
          el("span", { class: "fwrap" }, el("img", { class: "ficon", src: fileTypeIcon(r), alt: "", draggable: "false" }), r.linked ? linkMark() : ""),
          el("span", { class: "what" }, r.name || "Untitled")));
      } else if (view === "masonry") {
        rows.append(el("div", { class: "brick" + (r.pic ? " pic" : "") + (r.linked ? " linked" : ""), "data-thing": r.key || "", "data-file": r.file ? "1" : "", "data-place": r.place ? JSON.stringify(r.place) : "", title: r.name }, face(r, "face"), r.linked ? linkMark() : "",
          el("span", { class: "what" }, r.name || "Untitled"), r.pic ? "" : el("span", { class: "when" }, when)));
      } else {
        rows.append(el("div", { class: "row", "data-thing": r.key || "", "data-file": r.file ? "1" : "", "data-place": r.place ? JSON.stringify(r.place) : "", title: r.name },
          el("span", { class: "mark" }, TYPE_MARK[r.type] || ""), el("span", { class: "what" }, r.name || "Untitled"), r.linked ? linkMark() : "",
          el("span", { class: "when" }, when)));
      }
    }
    // The heading: where it is looking, as a path, its parts going back up, and an arrow up a folder.
    const head = el("div", { class: "head lib-head" });
    if (browse && cwd) {
      const up = el("button", { class: "ag-step", "data-lib-dir": cwd.split("/").slice(0, -1).join("/"), "data-widget": w.id, title: "Up a folder" });
      up.innerHTML = Icons.prev();
      head.append(up);
    }
    const parts = cwd ? cwd.split("/") : [];
    head.append(el("span", { class: "crumb", "data-lib-dir": "", "data-widget": w.id }, libraryTitle(w, data)));
    parts.forEach((p, i) => head.append(el("span", { class: "sep" }, "›"),
      el("span", { class: "crumb", "data-lib-dir": parts.slice(0, i + 1).join("/"), "data-widget": w.id }, p)));
    // Its order, at the right of the heading, on a board that is used: chosen there, and kept.
    if (boardInteractive) {
      const now = (SORTS.find(([k]) => k === (w.opts.sort || "date")) || SORTS[0])[1];
      const btn = el("button", { class: "lib-sort", "data-lib-sort": w.id, title: `Order: ${now}` });
      btn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M5 3v10M2.5 10.5 5 13l2.5-2.5M11 13V3M8.5 5.5 11 3l2.5 2.5"/></svg>';
      head.append(el("span", { class: "grow" }), btn);
    }
    box.append(el("div", { class: "b-list b-lib" }, head, rows));
  }

  // Each kind's own options, as items for its ⋯ menu: `set(change)` lays a change over its opts.
  function clockMenu(w, set) {
    return [{ head: "Face" },
      { label: "Digital", on: w.opts.face !== "analog", act: () => set({ face: "digital" }) },
      { label: "Analog", on: w.opts.face === "analog", act: () => set({ face: "analog" }) },
      { head: "Show" },
      { label: "Seconds", on: !!w.opts.seconds, act: () => set({ seconds: !w.opts.seconds }) },
      ...(w.opts.face === "analog" ? [] : [{ label: "Blinking colon", on: !!w.opts.blink, act: () => set({ blink: !w.opts.blink }) }])];
  }
  function dateMenu(w, set) {
    return [{ head: "Show" }, { label: "The year", on: !!w.opts.year, act: () => set({ year: !w.opts.year }) }];
  }
  function weatherMenu(w, set) {
    return [{ head: "Show" },
      { label: "Now", on: w.opts.show !== "days", act: () => set({ show: "today" }) },
      { label: "Five days", on: w.opts.show === "days", act: () => set({ show: "days" }) }];
  }
  function eventsMenu(w, set) {
    return [{ head: "View" },
      { label: "Today's agenda", on: w.opts.view === "agenda", act: () => set({ view: "agenda" }) },
      { label: "List of what's coming", on: w.opts.view !== "agenda", act: () => set({ view: "list" }) },
      ...(w.opts.view === "agenda" ? [] : [{ head: "How many" },
        ...[1, 2, 3, 5, 8, 12, 20].map((n) => ({ label: String(n), on: Number(w.opts.count) === n, act: () => set({ count: n }) }))])];
  }

  function healthMenu(w, set) {
    return [{ head: "Show" }, ...Object.entries(METRICS).map(([k, v]) => ({ label: v, on: w.opts.metric === k, act: () => set({ metric: k }) }))];
  }
  function tasksMenu(w, set, data) {
    const ch = data.choices || {};
    return [{ head: "Which" },
      ...WHENS.map(([k, v]) => ({ label: v, on: !w.opts.list && (w.opts.when ?? "today") === k, act: () => set({ when: k, list: "" }) })),
      ...((ch.lists || []).length ? [{ head: "Or a list" }, ...ch.lists.map((l) => ({ label: l.title, on: w.opts.list === l.id, act: () => set({ list: l.id }) }))] : []),
      ...(w.opts.list ? [] : [{ head: "Project" }, { label: "Any", on: !w.opts.project, act: () => set({ project: "" }) },
        ...(ch.projects || []).map((p) => ({ label: p.title, on: w.opts.project === p.id, act: () => set({ project: p.id }) }))]),
      { head: "Up to" }, ...[5, 10, 20, 50].map((n) => ({ label: String(n), on: Number(w.opts.limit) === n, act: () => set({ limit: n }) }))];
  }

  function libraryMenu(w, set, data) {
    const ch = data.choices || {};
    return [{ head: "View" }, ...VIEWS.map(([k, v]) => ({ label: v, on: (w.opts.view || "list") === k, act: () => set({ view: k }) })),
      ...(w.opts.view === "icons" ? [{ head: "Icon size" },
        ...[["large", "Large"], ["medium", "Medium"], ["small", "Small"]].map(([k, v]) => ({ label: v, on: (w.opts.iconSize || "large") === k, act: () => set({ iconSize: k }) }))] : []),
      { head: "From" },
      { label: w.opts.where === "folder" && w.opts.folder ? `Folder: ${libraryTitle(w, data)}` : "A folder…", on: w.opts.where === "folder",
        act: () => chooseFolder?.(w.id) },
      { label: "This project", on: !w.opts.list && (w.opts.where || "here") === "here", act: () => set({ where: "here", list: "" }) },
      { label: "The whole Library", on: !w.opts.list && w.opts.where === "all", act: () => set({ where: "all", list: "" }) },
      ...(ch.places || []).map((p) => ({ label: p.title, on: !w.opts.list && w.opts.where === p.id, act: () => set({ where: p.id, list: "" }) })),
      ...((ch.collections || []).length ? [{ head: "Or a collection" },
        ...ch.collections.map((l) => ({ label: l.title, on: w.opts.list === l.id, act: () => set({ list: l.id }) }))] : []),
      ...(w.opts.where === "folder" || w.opts.list ? [] : [{ head: "Show" },
        { label: "Everything", on: !w.opts.files, act: () => set({ files: false }) },
        { label: "Files, Writing and canvases", on: !!w.opts.files, act: () => set({ files: true }) }]),
      { head: "Kind" }, ...LIB_TYPES.map(([k, v]) => ({ label: v, on: (w.opts.type || "") === k, act: () => set({ type: k }) })),
      { head: "Order" }, ...SORTS.map(([k, v]) => ({ label: v, on: (w.opts.sort || "date") === k, act: () => set({ sort: k }) })),
      { head: "Up to" }, ...[[30, "30"], [100, "100"], [500, "500"], [2000, "All"]].map(([n, label]) => ({ label, on: Number(w.opts.limit) === n, act: () => set({ limit: n }) }))];
  }

  /**
   * Hue, saturation and brightness picked by dragging: `sv` the square, `hue` the bar, each with a `.knob`; `chose`
   * hears the color as it is dragged. `set(color, quiet)` puts the knobs on a color (quiet: without telling `chose`).
   */
  function colorPicker(sv, hue, chose) {
    let h = 0, s = 1, v = 1;
    const svKnob = sv.querySelector(".knob"), hueKnob = hue.querySelector(".knob");
    const hex = () => {
      const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
      return "#" + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
    };
    const show = (tell) => {
      sv.style.setProperty("--hue", h);
      svKnob.style.left = `${s * 100}%`;
      svKnob.style.top = `${(1 - v) * 100}%`;
      hueKnob.style.top = `${(h / 360) * 100}%`;
      if (tell) chose(hex());
    };
    const drag = (box, move) => box.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      box.setPointerCapture(e.pointerId);
      const at = (ev) => {
        const r = box.getBoundingClientRect();
        move(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)));
        show(true);
      };
      at(e);
      box.onpointermove = at;
      box.onpointerup = () => { box.onpointermove = box.onpointerup = null; };
    });
    drag(sv, (x, y) => { s = x; v = 1 - y; });
    drag(hue, (_x, y) => { h = Math.min(359, y * 360); });
    return {
      set(color, quiet = false) {
        const n = parseInt(color.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
        const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
        v = max; s = max ? d / max : 0;
        h = !d ? h : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
        if (h < 0) h += 360;
        show(!quiet);
      },
    };
  }

  const TICKERS = { clock: tickClock, date: tickDate };
  /** The page's way to choose a folder for a Library widget (`create`'s `chooseFolder`). */
  let chooseFolder = null;
  /** Whether the board is used, not only seen (the desktop's): its agenda gets day arrows. */
  let boardInteractive = false;
  /** The page's way to ask for a day's events beyond what was read (`create`'s `onWantDay`). */
  let boardWantDay = null;

  // ------------------------------------------------------------------ the board

  /**
   * A board drawn into `host`. `opts.onSave(widgets)`: Done pressed, with the layout to keep; `opts.onArrange(on)`:
   * arranging begun or ended.
   */
  function create(host, opts = {}) {
    let widgets = [], data = {}, arranging = false, before = null, bar = null;
    if (opts.chooseFolder) chooseFolder = opts.chooseFolder;
    if (opts.interactive) boardInteractive = true;
    if (opts.onWantDay) boardWantDay = opts.onWantDay;
    host.classList.add("board");
    // Used, not only looked at (the desktop's): an event opens on the calendar, a task in Tasks, its box ticks it done.
    if (opts.interactive) {
      host.classList.add("interactive");
      host.addEventListener("click", (e) => {
        if (arranging) return;
        const box = e.target.closest(".b-tasks .box"), task = e.target.closest("[data-task]"), ev = e.target.closest("[data-event]");
        const sorter = e.target.closest("[data-lib-sort]");
        if (sorter) {
          e.stopPropagation();
          const w = widgets.find((x) => x.id === sorter.dataset.libSort);
          if (w) Kit.menu(sorter, SORTS.map(([k, v]) => ({ label: v, on: (w.opts.sort || "date") === k,
            act: () => { w.opts = { ...w.opts, sort: k }; draw(); opts.onSave?.(JSON.parse(JSON.stringify(widgets))); } })), { dots: true });
          return;
        }
        const into = e.target.closest("[data-lib-dir]");
        if (into && into.dataset.widget) {
          libDir[into.dataset.widget] = into.dataset.libDir;
          draw();
          return;
        }
        const stepper = e.target.closest("[data-day-step]");
        if (stepper) {
          const n = Number(stepper.dataset.daystep ?? stepper.dataset.dayStep), id = stepper.dataset.widget;
          agendaDay[id] = n === 0 ? 0 : (agendaDay[id] || 0) + n;
          draw();
          return;
        }
        const thing = e.target.closest("[data-thing]");
        if (thing && thing.dataset.thing) {
          // A page opens in Notes, a canvas on the canvas; a file in its application; the rest on its Library card.
          if (thing.dataset.place && opts.onOpenPlace) { opts.onOpenPlace(...JSON.parse(thing.dataset.place)); return; }
          opts.onOpenThing?.(thing.dataset.thing, !!thing.dataset.file);
          return;
        }
        if (box && task && task.dataset.task) {
          e.stopPropagation();
          task.classList.add("done");
          const d = drawn.get(task.closest(".bw")?.dataset.id);
          if (d) d.text = "";   // drawn as it is at the next news, done or not
          opts.onDone?.(task.dataset.task);
        } else if (task && task.dataset.task) {
          opts.onOpenTask?.(task.dataset.task);
        } else if (ev) {
          const [calendar, uid, start] = JSON.parse(ev.dataset.event);
          if (uid) opts.onOpenEvent?.(calendar, uid, start);
        }
      });
    }

    const cell = () => ({ w: host.clientWidth / GRID, h: host.clientHeight / GRID });
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const place = (node, w) => Object.assign(node.style, {
      left: `${(w.x / GRID) * 100}%`, top: `${(w.y / GRID) * 100}%`, width: `${(w.w / GRID) * 100}%`, height: `${(w.h / GRID) * 100}%`,
    });

    /** Each widget on the board, by its id: its node, and what was drawn in it, as text. */
    const drawn = new Map();
    /**
     * The board as it is now. A widget that would be drawn the same is left alone, and one that is drawn again keeps its
     * place: news comes several times as another project's desktop is gone to, and all of it made anew each time had
     * the widgets jumping. A Library widget of this project's things waits for them, rather than put its name over the
     * last one's.
     */
    function draw() {
      if (arranging) {
        drawn.clear();
        host.replaceChildren(...widgets.map(widgetNode), bar);
        for (const s of host.querySelectorAll(".b-scroll")) s.settle?.();
        tick();
        return;
      }
      const before = new Map(drawn), nodes = [];
      drawn.clear();
      for (const w of widgets) {
        const had = before.get(w.id);
        if (had && awaited(w, data)) { place(had.node, w); drawn.set(w.id, had); nodes.push(had.node); continue; }
        const node = widgetNode(w), text = node.outerHTML;
        const kept = had && had.text === text ? had : { node, text, was: had && had.node };
        drawn.set(w.id, kept);
        nodes.push(kept.node);
      }
      // One taken off and put back loses its place, so those that stay are never moved.
      const stay = new Set(nodes);
      for (const n of [...host.children]) if (!stay.has(n) && ![...drawn.values()].some((d) => d.was === n)) n.remove();
      for (const d of drawn.values()) {
        const now = d.node.querySelector(".b-scroll"), old = d.was && d.was.querySelector(".b-scroll");
        const same = now && old && now.dataset.scene !== undefined && now.dataset.scene === old.dataset.scene;
        const at = same ? { scrollTop: old.scrollTop, setTo: old.setTo ?? 0 } : null;
        if (d.was && d.was.parentNode === host) d.was.replaceWith(d.node);
        else if (d.node.parentNode !== host) host.append(d.node);
        else continue;
        d.was = null;
        if (now && now.settle) now.settle(at);
        else if (at) now.scrollTop = at.scrollTop;
      }
      tick();
    }

    function widgetNode(w) {
      const kind = KINDS[w.kind];
      const node = el("div", { class: `bw ${w.style === "card" ? "card" : "bare"} k-${w.kind}`, "data-id": w.id });
      paintCard(node, w);
      const body = el("div", { class: "bc" });
      if (kind) kind.draw(body, w, data);
      node.append(body);
      place(node, w);
      if (arranging) {
        node.classList.add("arranging");
        const more = el("button", { class: "bw-more", title: "Options" }, "⋯");
        more.addEventListener("pointerdown", (e) => e.stopPropagation());
        more.addEventListener("click", (e) => { e.stopPropagation(); widgetMenu(w, more); });
        const size = el("div", { class: "bw-size", title: "Drag to resize" });
        size.addEventListener("pointerdown", (e) => drag(e, w, node, "size"));
        node.addEventListener("pointerdown", (e) => drag(e, w, node, "move"));
        node.append(more, size);
      }
      return node;
    }

    function drag(e, w, node, how) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const c = cell(), x0 = e.clientX, y0 = e.clientY, start = { ...w };
      node.setPointerCapture(e.pointerId);
      node.classList.add("dragging");
      const move = (m) => {
        const dx = Math.round((m.clientX - x0) / c.w), dy = Math.round((m.clientY - y0) / c.h);
        if (how === "move") {
          w.x = clamp(start.x + dx, 0, GRID - w.w);
          w.y = clamp(start.y + dy, 0, GRID - w.h);
        } else {
          w.w = clamp(start.w + dx, 2, GRID - w.x);
          w.h = clamp(start.h + dy, 1, GRID - w.y);
        }
        place(node, w);
      };
      const up = () => {
        node.removeEventListener("pointermove", move);
        node.removeEventListener("pointerup", up);
        node.removeEventListener("pointercancel", up);
        node.classList.remove("dragging");
        // Its text sized to its new box: drawn again.
        if (how === "size") { const fresh = widgetNode(w); node.replaceWith(fresh); tick(); }
      };
      node.addEventListener("pointermove", move);
      node.addEventListener("pointerup", up);
      node.addEventListener("pointercancel", up);
    }

    /** A card's own color and how much of it shows (`w.card`: {color, alpha}), and words dark enough to read on it. */
    function paintCard(node, w) {
      const c = w.card || {};
      node.classList.remove("on-light");
      if (w.style !== "card" || (!c.color && c.alpha == null)) return;
      const color = /^#[0-9a-fA-F]{6}$/.test(c.color || "") ? c.color : "#000000", alpha = c.alpha ?? 28;
      node.style.setProperty("--card", color);
      node.style.setProperty("--card-alpha", `${alpha}%`);
      // Dark words where they read better than light: on the card as it shows over a middling picture (its color laid
      // over grey as much as it shows), by contrast as the web's guidance reckons it. Mostly clear, the light words and
      // their shadow stay.
      if (alpha < 35) return;
      const lin = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((v) => (alpha / 100) * v + (1 - alpha / 100) * 0.45);
      const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const onWhite = 1.05 / (L + 0.05), onDark = (L + 0.05) / (lin(0x1c / 255) * 0.2126 + lin(0x1f / 255) * 0.7152 + lin(0x22 / 255) * 0.0722 + 0.05);
      node.classList.toggle("on-light", onDark > onWhite);
    }

    /** The card's color and transparency, chosen beside its ⋯: swatches, a color of your own, a slider. Seen as it changes. */
    function cardEditor(w, at) {
      document.querySelector(".card-editor")?.remove();
      const node = host.querySelector(`.bw[data-id="${CSS.escape(w.id)}"]`);
      const c = { color: "#000000", alpha: 28, ...(w.card || {}) };
      const apply = () => { w.card = { ...c }; if (node) paintCard(node, w); };
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#c98a5b";
      const swatches = ["#000000", "#16181a", "#2b2f33", "#ffffff", accent, "#3d5a80", "#2f6f55", "#7a4b8c", "#9c3d3d", "#b8862b"];
      const hex = el("input", { class: "hex", value: c.color, maxlength: "7", spellcheck: "false" });
      const range = el("input", { type: "range", min: "0", max: "100", step: "5", value: String(c.alpha) });
      const shown = el("span", { class: "n" }, `${c.alpha}%`);
      const mark = () => { for (const b of box.querySelectorAll(".sw")) b.classList.toggle("on", b.dataset.c.toLowerCase() === c.color.toLowerCase()); };
      // Any color: hue, saturation and brightness, as Settings picks its accent (settings-picker.js).
      const sv = el("div", { class: "sv" }, el("span", { class: "knob" })), hueBar = el("div", { class: "hue" }, el("span", { class: "knob" }));
      const wheel = colorPicker(sv, hueBar, (col) => { c.color = col; hex.value = col; mark(); apply(); });
      const box = el("div", { class: "card-editor" },
        el("div", { class: "lbl" }, "Card color"),
        el("div", { class: "sws" }, ...swatches.map((col) => {
          const b = el("button", { class: "sw", "data-c": col, style: `background:${col}`, title: col });
          b.addEventListener("click", () => { c.color = col; hex.value = col; wheel.set(col); mark(); apply(); });
          return b;
        })),
        el("div", { class: "pick" }, sv, hueBar),
        el("div", { class: "row" }, el("span", { class: "lbl" }, "Hex"), hex),
        el("div", { class: "lbl" }, "How much shows"),
        el("div", { class: "row" }, range, shown),
        el("div", { class: "row end" }, el("button", { class: "t-btn", onclick: () => box.remove() }, "Done")));
      hex.addEventListener("input", () => { if (/^#[0-9a-fA-F]{6}$/.test(hex.value.trim())) { c.color = hex.value.trim(); wheel.set(c.color, true); mark(); apply(); } });
      range.addEventListener("input", () => { c.alpha = Number(range.value); shown.textContent = `${c.alpha}%`; apply(); });
      box.addEventListener("pointerdown", (e) => e.stopPropagation());
      box.addEventListener("click", (e) => e.stopPropagation());
      document.body.append(box);
      wheel.set(c.color, true);
      mark();
      const r = (at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at.x, bottom: at.y, right: at.x });
      box.style.left = `${Math.max(8, Math.min(r.right - box.offsetWidth, innerWidth - box.offsetWidth - 8))}px`;
      box.style.top = `${Math.min(r.bottom + 6, innerHeight - box.offsetHeight - 8)}px`;
    }

    function widgetMenu(w, at) {
      const kind = KINDS[w.kind] || { menu: () => [] };
      const set = (change) => { w.opts = { ...w.opts, ...change }; draw(); };
      Kit.menu(at, [...kind.menu(w, set, data),
        ...(opts.extraMenu ? opts.extraMenu(w, () => draw()) : []),
        { head: "Style" },
        { label: "On the picture", on: w.style !== "card", act: () => { w.style = "bare"; draw(); } },
        { label: "On a card", on: w.style === "card", act: () => { w.style = "card"; draw(); } },
        ...(w.style === "card" ? [{ label: "Card color and transparency…", act: () => cardEditor(w, at) }] : []),
        "sep",
        { label: `Remove ${kind.name || "widget"}`, act: () => { widgets = widgets.filter((x) => x !== w); draw(); } }], { dots: true });
    }

    function add(kindName, extra = {}) {
      const kind = KINDS[kindName];
      const [w, h] = kind.size;
      // Where there is room, scanning from the top left; else over the middle.
      const free = (x, y) => !widgets.some((o) => x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h);
      let at = null;
      for (let y = 0; y <= GRID - h && !at; y++) for (let x = 0; x <= GRID - w && !at; x++) if (free(x, y)) at = { x, y };
      at ||= { x: Math.round((GRID - w) / 2), y: Math.round((GRID - h) / 2) };
      widgets.push({ id: `${kindName}-${Date.now().toString(36)}`, kind: kindName, ...at, w, h, style: kind.style, opts: { ...kind.opts, ...extra },
        ...(opts.newWidget ? opts.newWidget() : {}) });
      draw();
    }

    function makeBar() {
      const addBtn = el("button", { class: "t-btn" }, "+ Add");
      addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        Kit.menu(addBtn, ADDS.map((a) => (a === "sep" ? a : { label: a[0], act: () => add(a[1], a[2] || {}) })));
      });
      const done = el("button", { class: "t-btn primary" }, "Done");
      done.addEventListener("click", (e) => { e.stopPropagation(); arrange(false, true); });
      const cancel = el("button", { class: "t-btn" }, "Cancel");
      cancel.addEventListener("click", (e) => { e.stopPropagation(); arrange(false, false); });
      const b = el("div", { class: "board-bar" }, el("span", { class: "hint" }, "Drag to move, the corner to resize"), addBtn, cancel, done);
      b.addEventListener("pointerdown", (e) => e.stopPropagation());
      return b;
    }

    function arrange(on, keep = false) {
      if (on === arranging) return;
      if (on) {
        before = JSON.stringify(widgets);
        bar = makeBar();
      } else if (keep) {
        opts.onSave?.(JSON.parse(JSON.stringify(widgets)));
      } else if (before) {
        widgets = JSON.parse(before);
      }
      arranging = on;
      if (!on) document.querySelector(".card-editor")?.remove();
      host.classList.toggle("arranging", on);
      draw();
      opts.onArrange?.(on);
    }

    function tick() {
      const now = new Date();
      for (const w of widgets) {
        const t = TICKERS[w.kind];
        const node = host.querySelector(`.bw[data-id="${CSS.escape(w.id)}"] .bc`);
        if (t && node) t(node, w, data, now);
      }
    }

    return {
      /** The layout and what its widgets show; drawn again unless the layout is being arranged (only `data` then). */
      set(list, given) {
        data = given || {};
        if (!arranging) widgets = JSON.parse(JSON.stringify(list || []));
        draw();
      },
      tick,
      arrange,
      /** A change laid over one widget's options (a folder chosen for it): drawn again. */
      setOpts(id, change) {
        const w = widgets.find((x) => x.id === id);
        if (w) { w.opts = { ...w.opts, ...change }; draw(); }
      },
      get arranging() { return arranging; },
    };
  }

  return { create, GRID, KINDS };
})();
