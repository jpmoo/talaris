// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Today: what the live pill opens. The tasks pinned for the day, at the top. All that is on now (the pill says one thing at a time), what is left of the day's
// events, and what is due, with a line to add a task. In the popup's page (popup.js), and drawn afresh each time.

const Today = (() => {
  const el = Kit.el, box = (id) => document.getElementById(id);
  const MOST_TASKS = 6;
  const asked = Kit.core((id, method, path, body) => !!bridge && (bridge.core(id, method, path, body), true));
  const go = (what, more = {}) => bridge && bridge.todayDo(JSON.stringify({ do: what, ...more }));
  let live = {}, tasks = null, failed = "", tick = null;

  const btn = (text, act, title = "") => el("button", { class: "t-btn small", ...(title ? { title } : {}), onclick: (e) => { e.stopPropagation(); act(); } }, text);
  const icon = (svg) => { const s = el("span", { class: "td-ic" }); s.innerHTML = svg; return s; };

  /** A title, each thing it names by @ a chip of its own: pressed, that thing's card in the Library, not the row's. */
  const titled = (row) => MentionChips.title(row, { cls: "td-t", open: (id) => bridge && bridge.libraryAt(`e:${id}`) });

  // ------------------------------------------------------------ on now
  function nowRows() {
    const rows = [], l = live.listening || {}, now = Date.now();
    if (live.code) rows.push(el("div", { class: "td-row" }, icon(Icons.lock()), el("b", { class: "td-code" }, live.code.code),
      el("span", { class: "td-t dim" }, live.code.sender || ""), btn("Copy", () => go("copy")), btn("Done", () => go("forget-code"))));
    if (l.up || l.busy) {
      const text = l.up ? (l.paused ? "Paused" : `Listening ${LivePill.span(now - (l.since || now))}`) : l.held ? "Waiting for Morgan" : "Distilling…";
      rows.push(el("div", { class: "td-row" }, el("i", { class: `td-hear${l.up && !l.paused ? " on" : ""}` }), el("span", { class: "td-t" }, text),
        ...(l.up ? [btn(l.paused ? "Go on" : "Pause", () => bridge.listenDo("pause")), btn("Stop", () => bridge.listenDo("stop"), "Stop and review"),
          btn("More", () => go("listen-menu"))] : [])));
    }
    for (const t of (live.timers || []).filter((x) => x.at > now && x.at - now < 86400000)) {
      const b = el("button", { class: "t-btn small" }, "Cancel");
      Kit.twice(b, { key: `today-timer-${t.id}`, ask: "Cancel?", act: () => bridge.cancelReminder(t.id) });
      rows.push(el("div", { class: "td-row" }, icon(t.text ? Icons.clock() : Icons.timer()), el("span", { class: "td-t" }, t.text || "Timer"),
        el("span", { class: "td-n" }, Kit.future(t.at)), b));
    }
    return rows;
  }
  function drawNow() {
    // Not while a Cancel waits for its second press: drawn again, it would forget it was asked.
    if (document.querySelector("#td-now .armed")) return;
    box("td-now").replaceChildren(...nowRows());
    refit();
  }

  // ------------------------------------------------------------ the day's events
  function drawEvents() {
    const now = Date.now(), end = +Kit.addDays(Kit.startOfDay(new Date()), 1);
    const left = (live.events || []).filter((e) => !e.declined && e.end > now && e.start < end);
    const l = live.listening || {};
    let first = true;
    box("td-events").replaceChildren(...(left.length ? left.map((e) => {
      const near = !e.allDay && e.start - now < LivePill.LEAD, join = near ? LivePill.joinUrl(e.words) : "";
      const listen = near && first && !l.up && !l.busy;
      if (!e.allDay) first = false;
      return el("div", { class: `td-row press${!e.allDay && e.start <= now ? " on" : ""}`, onclick: () => go("event", { calendar: e.calendar, uid: e.uid, start: String(e.start) }) },
        el("span", { class: "td-at" }, e.allDay ? "All day" : Kit.clock(e.start)), titled({ title: e.title }),
        ...(join ? [btn("Join", () => { bridge.openUrl(join); bridge.file(); })] : []), ...(listen ? [btn("Listen", () => go("listen"))] : []));
    }) : [Kit.empty("Nothing more today")]));
  }

  // ------------------------------------------------------------ what is pinned, and what is due
  const failedTo = (err) => { Kit.say(box("td-msg"), err.message, true); refit(); };
  const pinnedNow = () => (live.pins || []).filter((p) => Kit.sameDay(new Date(p.at), new Date()));
  /** Its box: done as it is pressed, and `after`. */
  function checkOf(t, after) {
    const check = el("button", { class: "td-check", title: "Done", onclick: async (e) => {
      e.stopPropagation();
      check.classList.add("on");
      try { await asked.call("POST", `/tasks/${encodeURIComponent(t.id)}/done`, { done: true }); after(); }
      catch (err) { check.classList.remove("on"); failedTo(err); }
    } }, "✓");
    return check;
  }
  const taskMenu = (e, t) => Kit.taskMenu(e, { id: t.id, ask: asked.call, failed: failedTo });
  function drawPinned() {
    box("td-pinned").replaceChildren(...pinnedNow().map((t) => el("div", { class: "td-row press", title: t.title, onclick: () => go("task", { id: t.id }), oncontextmenu: (e) => taskMenu(e, t) },
      checkOf(t, () => { live.pins = (live.pins || []).filter((x) => x.id !== t.id); drawPinned(); readTasks(); }), titled(t),
      btn("Unpin", () => asked.call("POST", `/tasks/${encodeURIComponent(t.id)}/pin`, { on: false }).catch(failedTo)))));
    refit();
  }
  // ------------------------------------------------------------ Morgan's Musings: what you were at, matched to what you keep
  let muses = [], allMuses = false; // past the first few, once asked for
  const FEW = 3;
  const readMusings = async () => { try { muses = await asked.call("GET", "/musings") || []; } catch { muses = []; } drawMusings(); };
  function drawMusings() {
    const reply = (m, yes) => asked.call("POST", `/musings/${m.id}`, { yes }).then((left) => {
      muses = left || [];
      drawMusings();
      const does = LivePill.museDoes(m);
      if (yes) Kit.say(box("td-msg"), does.did);
      if (yes && does.opens) bridge.file();
      refit();
    }).catch(failedTo);
    box("td-musings").replaceChildren(...(allMuses || muses.length === FEW + 1 ? muses : muses.slice(0, FEW)).map((m) => {
      const [before, name, after] = LivePill.museParts(m), does = LivePill.museDoes(m);
      return el("div", { class: "td-muse" }, el("p", {}, before, el("b", {}, name), after, ...(m.why && !after.includes(m.why) ? [el("small", {}, m.why)] : [])),
        el("div", {}, btn(does.yes, () => reply(m, true)), btn(does.no, () => reply(m, false))));
    }), ...(!allMuses && muses.length > FEW + 1 ? [btn(`${muses.length - FEW} more`, () => { allMuses = true; drawMusings(); })] : []));
    refit();
  }
  async function readTasks() {
    const day = Kit.isoDay(new Date());
    try {
      const rows = await asked.call("GET", `/tasks/days?from=${day}&to=${day}&overdue=1`);
      // Today's, then what is late, the latest due first. What only starts today or runs through it is not due.
      tasks = (rows || []).filter((t) => !t.complete && t.due && t.due.slice(0, 10) <= day)
        .sort((a, b) => b.due.slice(0, 10).localeCompare(a.due.slice(0, 10)) || a.title.localeCompare(b.title));
      failed = "";
    } catch (e) { failed = e.message; }
    drawTasks();
  }
  function drawTasks() {
    // One pinned is at the top already.
    const up = new Set(pinnedNow().map((p) => p.id));
    const day = Kit.isoDay(new Date()), all = (tasks || []).filter((t) => !up.has(t.id));
    box("td-due").textContent = all.length ? String(all.length) : "";
    box("td-tasks").replaceChildren(...(failed && !all.length ? [Kit.empty(failed)] : !tasks ? [] : !all.length ? [Kit.empty("Nothing due")] : all.slice(0, MOST_TASKS).map((t) => {
      const check = checkOf(t, () => { tasks = tasks.filter((x) => x.id !== t.id); drawTasks(); });
      const late = t.due.slice(0, 10) < day;
      return el("div", { class: "td-row press", onclick: () => go("task", { id: t.id }), oncontextmenu: (e) => taskMenu(e, t) }, check, titled(t),
        ...(late ? [el("span", { class: "td-n late" }, Kit.relDay(new Date(`${t.due.slice(0, 10)}T12:00`)))] : []));
    })));
    const more = all.length - MOST_TASKS;
    box("td-more").hidden = more <= 0;
    box("td-more").textContent = `${more} more in Tasks`;
    refit();
  }
  // The project the next one is made in: chosen beside the line, and none again once it is added.
  let project = null, projects = [];
  const readProjects = async () => { try { projects = (await asked.call("GET", "/tasks/projects") || []).filter((p) => !p.archived); } catch { /* as they were */ } };
  function setProject(p) {
    project = p;
    box("td-proj").querySelector(".lbl").textContent = p ? p.title : "Project";
    box("td-proj").classList.toggle("none", !p);
  }
  /** Chosen from a menu under the line, which may hang past the panel's edge: the window is given room for it, and the panel stays the size it is. */
  async function pickProject() {
    const b = box("td-proj"), panel = box("today"), MENU = 300;
    if (Kit.openedBy() === b) { Kit.popAway(); return; }
    if (!projects.length) await readProjects();
    const choose = (p) => { setProject(p); box("td-add").focus(); };
    const items = [...(project ? [{ label: "No project", act: () => choose(null) }, "sep"] : []),
      ...projects.map((p) => ({ label: p.title, on: Boolean(project) && p.id === project.id, act: () => choose(p) }))];
    if (!items.length) { Kit.say(box("td-msg"), "No projects"); refit(); return; }
    const resized = () => new Promise((done) => { addEventListener("resize", done, { once: true }); setTimeout(done, 250); refit(); });
    const held = panel.style.height = `${panel.getBoundingClientRect().height}px`;
    panel.style.bottom = "auto";
    if (innerHeight - b.getBoundingClientRect().bottom < MENU) {
      panel.dataset.room = String(Math.ceil(b.getBoundingClientRect().bottom + MENU));
      await resized();
    }
    Kit.menu(b, items, { dots: true, onClose: async () => {
      delete panel.dataset.room;
      // Held until the window is its size again: let go of before, it would fill the room for a moment.
      await resized();
      if (panel.dataset.room || Kit.openedBy() === b || panel.style.height !== held) return;
      panel.style.height = panel.style.bottom = "";
      refit();
    } });
  }
  async function add() {
    const q = Kit.quickTask(box("td-add").value);
    if (!q.title) return;
    const due = q.due || Kit.isoDay(new Date());
    try {
      await asked.call("POST", "/tasks", { title: q.title, due, ...(q.tags.length ? { tags: q.tags } : {}), ...(project ? { projects: [project.id] } : {}) });
      box("td-add").value = "";
      setProject(null);
      Kit.say(box("td-msg"), due === Kit.isoDay(new Date()) ? "" : `Added for ${Kit.day(new Date(`${due}T12:00`))}`);
      readTasks();
    } catch (e) { Kit.say(box("td-msg"), e.message, true); }
    refit();
  }

  /** What is on, told again while the panel is out. */
  function told(now) { live = now || {}; drawPinned(); drawNow(); drawEvents(); if (tasks) drawTasks(); }
  function open(now) {
    tasks = null;
    failed = "";
    box("td-day").textContent = Kit.day(new Date(), { month: "long" });
    box("td-add").value = "";
    Kit.say(box("td-msg"), "");
    Kit.popAway();
    setProject(null);
    readProjects();
    told(now);
    drawTasks();
    readTasks();
    muses = [];
    drawMusings();
    readMusings();
    clearInterval(tick);
    // The counting only while it is looked at, and only if something counts.
    tick = setInterval(() => {
      if (document.body.dataset.popup !== "today") { clearInterval(tick); return; }
      if ((live.listening || {}).up || (live.timers || []).length) drawNow();
    }, 1000);
  }
  box("td-add").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  box("td-proj").addEventListener("click", (e) => { e.stopPropagation(); pickProject(); });
  box("td-cal").addEventListener("click", () => go("calendar"));
  box("td-more").addEventListener("click", () => bridge && bridge.openPanel("tasks"));
  return { open, told, reply: (text) => asked.reply(JSON.parse(text)) };
})();
