// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Listening's review (listen.html; the core's listen.ts): the drafts listening made, each unreviewed until approved
// here — the meeting it was, who each voice was, the summary, where it stands, the decisions, the todos — changed as
// you see fit and kept as you go, then approved into that day's daily note, or discarded.

"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const el = Kit.el; // kit.js: one for every page

  let bridge = null;
  let surface = { up: false };
  const WINDOW = new URLSearchParams(location.search).has("window");
  if (WINDOW) document.documentElement.dataset.window = "1";
  const asked = Kit.core((id, method, path, body) => !!bridge && (bridge.core(id, method, path, body), true));
  const api = (method, path, body) => asked.call(method, path, body);
  function say(text, error = false) { Kit.say($("msg"), text, error, 0); }
  const failed = (e) => say(e.message, true);
  const enc = encodeURIComponent;

  let drafts = [];
  let d = null;            // the draft open
  let choices = { people: [], projects: [] };
  let poll = null;
  let saving = Promise.resolve();
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayOf = (ms) => Kit.day(new Date(ms), { weekday: true });

  async function load(id) {
    clearTimeout(poll);
    try {
      [drafts, choices] = await Promise.all([api("GET", "/listenings"), api("GET", "/listenings/choices").catch(() => choices)]);
      const want = id || (d && d.id) || (drafts.length === 1 ? drafts[0].id : "");
      d = want ? drafts.find((x) => x.id === want) || null : null;
      draw();
      // Matched to the open tasks by an older way: matched again, and the todos drawn with what it finds.
      if (d && d.rematch) {
        const id = d.id;
        say("Looking for open tasks these may be…");
        api("POST", `/listenings/${enc(id)}/match`).then((x) => {
          drafts = drafts.map((y) => (y.id === id ? x : y));
          if (d && d.id === id) { d = x; draw(); }
          say("");
        }).catch(failed);
      }
    } catch (e) { failed(e); }
  }

  // ---------------------------------------------------------------- drawing

  // The shared editor, for your notes and each todo: what they name by @ chosen as you type, as on the meeting page.
  const editorMod = import("./editor.js");
  const mentions = () => (window.TalarisMentions ? TalarisMentions(api, null) : undefined);
  let editors = [];
  /** An editor in `host`, kept until the page is drawn again. */
  function field(host, text, options) {
    editorMod.then((mod) => {
      if (!host.isConnected) return;
      const ed = mod.createEditor(host, text, { live: true, compact: true, mentions: mentions(), ...options });
      editors.push(ed);
    });
    return host;
  }

  function draw() {
    for (const ed of editors) { try { ed.destroy(); } catch { /* gone */ } }
    editors = [];
    const main = $("main");
    $("foot").hidden = !d;
    drawAsk();
    if (!d) {
      main.replaceChildren(drafts.length
        ? el("div", { class: "drafts" },
          el("p", { class: "notice" }, el("b", {}, "Unreviewed."), " Made by AI listening, and may not be accurate. Nothing from them is anywhere until you approve it."),
          ...drafts.map((x) => el("div", { class: "choice", onclick: () => { d = x; draw(); } },
            el("span", {}, x.title || "Meeting"), el("span", { class: "t" }, `${dayOf(x.from)} · ${clock(x.from)}–${clock(x.to)}${x.state === "distilling" ? " · distilling…" : x.state === "failed" ? " · failed" : ""}`))))
        : Kit.empty("Nothing from listening waits for review"));
      return;
    }
    const parts = [el("p", { class: "notice" }, el("b", {}, "Unreviewed."), " Made by AI listening, and may not be accurate. Nothing here is saved anywhere until you approve it; then it goes into the daily note for ",
      el("b", {}, dayOf(d.from)), ".")];
    parts.push(el("div", { class: "when" }, (d.parts && d.parts.length ? d.parts : [d]).map((p) => `${clock(p.from)}–${clock(p.to)}`).join(", ")
      + (d.parts && d.parts.length > 1 ? " · with a break" : "")));
    if (d.continuesApproved) {
      parts.push(el("p", { class: "hint" }, "This continues a meeting you approved already. Approving it rewrites that meeting's section in the daily note; the tasks made then are kept as they are."));
    }
    if (d.state === "distilling") {
      parts.push(el("p", {}, "Distilling what was heard… this takes a minute or two for a long meeting."));
      poll = setTimeout(() => load(d.id), 3000);
      $("approve").disabled = true;
      $("main").replaceChildren(...parts);
      return;
    }
    if (d.lost) parts.push(el("p", { class: "bad" }, `About ${Math.max(1, Math.round(d.lost / 60))} min of speech could not be heard: Morgan was out of reach too long.`));
    if (d.state === "failed") {
      parts.push(el("p", { class: "bad" }, `It could not be distilled: ${d.error || "Morgan did not answer"}.`));
      if (d.canRetry) {
        parts.push(el("p", { class: "hint" }, "Tried again by itself every minute for half an hour."),
          el("button", { class: "t-btn", onclick: () => api("POST", `/listenings/${enc(d.id)}/retry`).then((x) => { d = x; draw(); }).catch(failed) }, "Try again now"));
      }
      $("approve").disabled = true;
      $("main").replaceChildren(...parts);
      return;
    }
    $("approve").disabled = false;
    const title = el("input", { type: "text", class: "title", value: d.title, placeholder: "What the meeting was" });
    title.addEventListener("change", () => edit({ title: title.value }));
    parts.push(el("h3", {}, "Meeting"), title);
    // The calendar's events around it, or none — and then, if you like, one made.
    const pick = (i) => edit({ event: i });
    // Each with its time and where it is from — and the same meeting's other copies, which may say another time.
    const span = (c) => `${new Date(c.start).toDateString() === new Date(d.from).toDateString() ? "" : `${dayOf(c.start)}, `}${clock(c.start)}–${clock(c.end)}`;
    parts.push(el("h3", {}, "On the calendar"),
      ...d.candidates.map((c, i) => el("label", { class: "choice" }, el("input", { type: "radio", name: "ev", checked: d.event === i, onchange: () => pick(i) }),
        el("span", { class: "ev" }, el("span", {}, c.title),
          el("span", { class: "t" }, `${span(c)}${c.source ? ` · ${c.source}` : ""}`),
          ...(c.also || []).map((a) => el("span", { class: "t" }, `Also ${span(a)} · ${a.source}`))))),
      el("label", { class: "choice" }, el("input", { type: "radio", name: "ev", checked: d.event < 0, onchange: () => pick(-1) }),
        el("span", {}, d.candidates.length ? "None of these" : "Nothing on the calendar then")));
    if (d.event < 0) {
      parts.push(el("label", { class: "choice" }, el("input", { type: "checkbox", checked: d.makeEvent, onchange: (e) => edit({ makeEvent: e.target.checked }) }),
        el("span", {}, "Make an event on Talaris's calendar for it")));
    }
    if (d.reread) {
      parts.push(el("div", { class: "reread" }, el("button", { class: "t-btn small", onclick: (e) => {
        if (!Kit.ask(e.currentTarget, { key: `reread:${d.id}`, ask: "Replace the summary, decisions and todos?" })) return;
        saving.then(() => api("POST", `/listenings/${enc(d.id)}/reread`)).then((x) => { d = x; draw(); }).catch(failed);
      } }, "Read again with this event's details")));
    } else if (d.used && d.used.length && d.event >= 0) parts.push(el("p", { class: "hint" }, `Read with ${d.used.join(", ")}`));
    // What it was about: the projects it goes under, and those it may, each with what says so. Taken only if chosen.
    const chosen = d.projects || [], projectName = (id) => (choices.projects.find((p) => p.id === id) || {}).title || "";
    const file = (ids) => edit({ projects: ids });
    const ideas = (d.ideas || []).filter((x) => !chosen.includes(x.id) && projectName(x.id));
    const rest = choices.projects.filter((p) => !chosen.includes(p.id));
    parts.push(el("h3", {}, "Projects"), el("div", { class: "projects" },
      ...chosen.filter(projectName).map((id) => el("span", { class: "in" }, projectName(id),
        el("button", { title: `Not for ${projectName(id)}`, "aria-label": `Not for ${projectName(id)}`, onclick: () => file(chosen.filter((x) => x !== id)) }, "×"))),
      rest.length ? Kit.choice([{ value: "", label: chosen.length ? "Add another…" : "Add a project…" }, ...rest.map((p) => ({ value: p.id, label: p.title }))], "",
        (v) => v && file([...chosen, v])) : null),
      ...ideas.map((x) => el("div", { class: "idea" }, el("button", { class: "t-btn small", onclick: () => file([...chosen, x.id]) }, `Add to ${projectName(x.id)}`),
        el("span", { class: "hint" }, x.why))));
    if (d.series && chosen.length) parts.push(el("p", { class: "hint" }, "This meeting repeats, so only this one is filed"));
    // Who each voice was.
    if (d.speakers.length) parts.push(el("h3", {}, "Voices"));
    // How many different people spoke, in the room and on the call together: one person's voice is often detected as
    // several, and told the count, the most alike are gathered (the core's listen.ts, `regroup`) — only ever into fewer,
    // and never a room voice with a call voice. A count above what was detected is answered, not quietly dropped.
    const detected = d.speakers.length;
    if (d.room || detected > 1) {
      const n = el("input", { type: "number", min: "0", max: String(d.room ? 40 : detected), value: d.room ? String(d.room) : "", placeholder: String(detected), class: "room-n",
        onchange: (e) => {
          const want = Math.max(0, parseInt(e.target.value, 10) || 0);
          if (!d.room && want > detected) {
            e.target.value = "";
            say(`Only ${detected} voices were detected, so no more than ${detected} people can be told apart`, true);
            return;
          }
          say("Gathering voices…");
          edit({ room: want });
        } });
      parts.push(el("label", { class: "room" },
        el("span", {}, d.room ? "How many different people actually spoke?" : `${detected} voices detected. How many different people actually spoke?`), n,
        d.room ? el("span", { class: "hint" }, `${d.roomFrom ? `Guessed from ${d.roomFrom}. ` : ""}Clear the box to see the voices as detected.`)
          : (d.candidates[d.event] || {}).expect ? el("span", { class: "hint" }, `${d.candidates[d.event].expect.n} people expected`) : null));
    }
    // Who was invited to it first, then everyone.
    const known = new Map(choices.people.map((p) => [p.id, p]));
    const named = (p) => ((known.get(p.id) || p).voice ? `${p.name} · voice known` : p.name);
    const invited = ((d.candidates[d.event] || {}).people || []).filter((p) => p.id.startsWith("new:") || known.has(p.id)).slice().sort((a, b) => a.name.localeCompare(b.name));
    const invitedIds = new Set(invited.map((p) => p.id));
    const others = choices.people.filter((p) => !invitedIds.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
    for (const s of d.speakers) {
      // Someone not in Talaris yet: named here, made a person when the meeting is approved.
      const isNew = (s.person || "").startsWith("new:");
      const name = el("input", { type: "text", class: "new-name", placeholder: "Their name", value: isNew ? s.person.slice(4) : "",
        onchange: (e) => edit({ people: { [s.label]: e.target.value.trim() ? `new:${e.target.value.trim()}` : "" } }),
        onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } });
      name.hidden = !isNew;
      const person = (p) => ({ value: p.id, label: p.id.startsWith("new:") ? `${p.name} · new` : named(p) });
      const sel = Kit.choice([
        { value: "", label: "Someone else" },
        { value: "me", label: "You" },
        { value: "+new", label: "New person…" },
        ...(isNew ? [{ value: s.person, label: `${s.person.slice(4)} · new` }] : []),
        ...(invited.length ? [{ head: "Invited" }, ...invited.filter((p) => p.id !== s.person || !isNew).map(person), { head: "Everyone" }] : []),
        ...others.map(person),
      ], s.person || "", (v) => {
        if (v === "+new") { name.hidden = false; name.focus(); return; }
        edit({ people: { [s.label]: v } });
      });
      parts.push(el("div", { class: "voice" },
        el("span", { class: "lbl" }, s.label, el("small", {}, `${s.channel === "call" ? "on the call" : "in the room"} · ${Math.max(1, Math.round(s.seconds / 60))} min`)),
        el("span", { class: "said", title: s.sample || "" }, s.sample ? `“${s.sample}”` : ""),
        el("span", {}, sel, name, isNew ? el("div", { class: "guess" }, "Added as a new person when you approve") : null,
          s.matched && s.person ? el("div", { class: "guess" }, `Guessed by voice${s.score ? ` (${s.score})` : ""}: check it`) : null)));
    }
    // Who said it is changed in the words below already; read again, they are weighed anew by who each was.
    if (d.rereadNames && !d.reread) {
      parts.push(el("div", { class: "reread" }, el("button", { class: "t-btn small", onclick: (e) => {
        if (!Kit.ask(e.currentTarget, { key: `names:${d.id}`, ask: "Replace the summary, decisions and todos?" })) return;
        saving.then(() => api("POST", `/listenings/${enc(d.id)}/reread`)).then((x) => { d = x; draw(); }).catch(failed);
      } }, "Read again with these names")));
    }
    if (d.speakers.length) parts.push(el("p", { class: "hint" }, "A voice you name is saved to that person's card (yours, to Talaris), so it is known next time."));
    // What it came to.
    const area = (key, label, rows = 4) => {
      const t = el("textarea", { rows: String(rows) });
      t.value = d[key] || "";
      t.addEventListener("change", () => edit({ [key]: t.value }));
      return [el("h3", {}, label), t];
    };
    parts.push(...area("summary", "Summary", Math.min(22, Math.max(5, Math.ceil((d.summary || "").length / 95) + (d.summary || "").split("\n").length))));
    // The agenda as the meeting page left it: done or skipped as you marked it there, or heard come up by Morgan; marked
    // again here, the summary's lines of what was not heard and what was skipped are written again (listen.ts).
    if (d.agenda && d.agenda.length) {
      const SIGN = { done: "✓", heard: "✓", skipped: "–", open: "" }, TIP = { done: "Done", heard: "Morgan heard it come up", skipped: "Skipped", open: "Not marked" };
      const markMenu = (at, x) => {
        if (Kit.openedBy() === at) { Kit.popAway(); return; }
        const set = (mark) => saving.then(() => edit({ agenda: { item: x.item, mark } }));
        Kit.menu(at, [...(x.mark === "heard" ? [{ label: "Heard come up", on: true, act: () => {} }] : []),
          { label: "Done", on: x.mark === "done", act: () => set("done") }, { label: "Skipped", on: x.mark === "skipped", act: () => set("skipped") },
          { label: "Not done", on: x.mark === "open", act: () => set("open") }], { dots: true });
      };
      parts.push(el("h3", {}, "Agenda"), el("div", { class: "agenda" }, ...d.agenda.map((x) => el("div", { class: `agenda-row ${x.mark}` },
        el("button", { class: "mark", title: `${TIP[x.mark] || ""}. Press to mark it done or skipped`, onclick: (e) => markMenu(e.currentTarget, x) }, SIGN[x.mark] || ""),
        el("span", { class: "item" }, x.item)))));
    }
    parts.push(...area("outcome", "Where it stands", 2));
    const dec = el("textarea", { rows: "3", placeholder: "One per line" });
    dec.value = d.decisions.join("\n");
    dec.addEventListener("change", () => edit({ decisions: dec.value.split("\n").map((x) => x.trim()).filter(Boolean) }));
    parts.push(el("h3", {}, "Decided"), dec);
    // The todos: each a task once approved, filed and dated only where the meeting was sure, or you are.
    parts.push(el("h3", {}, "To do"));
    const todos = d.todos.map((t) => ({ ...t }));
    const saveTodos = () => edit({ todos });
    // Whose each todo is: one of the voices. Yours (or no one's) is made a task; someone else's is in the note only.
    const voiceName = (sp) => {
      if (!sp.person) return sp.label;
      if (sp.person === "me") return "You";
      if (sp.person.startsWith("new:")) return sp.person.slice(4);
      return (choices.people.find((p) => p.id === sp.person) || {}).name || sp.label;
    };
    const whoPick = (t) => {
      const w = (t.who || "").trim().toLowerCase();
      const at = w ? d.speakers.find((sp) => sp.label.toLowerCase() === w || voiceName(sp).toLowerCase() === w) : null;
      const mine = !w || w === "you" || w === "me" || (at && at.person === "me");
      const sel = Kit.choice([
        { value: "", label: "No one in particular" },
        ...d.speakers.map((sp) => ({ value: sp.label, label: sp.person ? `${voiceName(sp)} (${sp.label})` : sp.label })),
        ...(w && !at && !mine ? [{ value: t.who, label: t.who }] : []),
      ], at ? at.label : mine ? (d.speakers.find((sp) => sp.person === "me") || { label: "" }).label : t.who,
      (v) => { t.who = v; saveTodos().then(draw); }, { cls: "who-sel" });
      return el("div", { class: "who" }, "For ", sel, el("span", { class: "whose" }, mine ? " · a task of yours" : " · in the note, not your tasks"));
    };
    todos.forEach((t) => {
      const dueSaid = (iso) => (iso ? ` · due ${Kit.day(new Date(`${iso.slice(0, 10)}T12:00`), { weekday: false })}` : "");
      // Said to be an open task already (chosen here): that task, linked rather than made; undone by Not this.
      if (t.task && t.chosen) {
        const m = (t.matches || []).find((x) => x.id === t.task) || { title: t.text, due: "" };
        const row = el("div", { class: `todo${t.keep ? "" : " off"}` },
          el("input", { type: "checkbox", checked: t.keep, title: "Link it in the daily note", onchange: (e) => { t.keep = e.target.checked; row.classList.toggle("off", !t.keep); saveTodos(); } }),
          el("span", {}, `“${t.text}”`),
          el("span", { class: "match-on", style: "grid-column: 3 / -1" }, "Is ", el("b", {}, m.title), dueSaid(m.due), " ",
            el("button", { class: "t-btn small", onclick: () => { delete t.task; delete t.chosen; saveTodos().then(draw); } }, "Not this")));
        parts.push(row);
        return;
      }
      // Made a task already (the approved earlier part): kept as it is, changed in Tasks.
      if (t.task) {
        parts.push(el("div", { class: "todo" }, el("input", { type: "checkbox", checked: true, disabled: true, title: "Already a task" }),
          el("span", {}, t.text), el("span", { class: "who", style: "grid-column: auto; margin: 0" }, "Already a task")));
        return;
      }
      // As tall as what it says: the whole todo read, however long; no line breaks of its own; @ names someone or something.
      let soon = null;
      const text = el("div", { class: "todo-text field-editor" });
      requestAnimationFrame(() => field(text, t.text, { singleLine: true, placeholder: "What to do",
        onChange: (v) => { t.text = v; clearTimeout(soon); soon = setTimeout(saveTodos, 500); },
        onEnter: () => { clearTimeout(soon); saveTodos(); document.activeElement && document.activeElement.blur(); } }));
      const proj = Kit.choice([{ value: "", label: "No project" }, ...choices.projects.map((p) => ({ value: p.id, label: p.title }))],
        t.project || "", (v) => { t.project = v; saveTodos(); });
      // When it is available and when it is due, once it is a task (as its card says them): each in Kit's month (themed,
      // as every picker here), with the quick days and Clear — not the engine's date field, which was neither, nor labeled.
      const datePick = (key, said, none, title) => {
        const day = () => (t[key] ? new Date(`${t[key].slice(0, 10)}T12:00`) : null);
        const lbl = el("span", { class: "lbl" });
        const b = el("button", { class: "pick due-pick", title, onclick: (ev) => {
          ev.stopPropagation();
          if (Kit.openedBy() === b) { Kit.popAway(); return; }
          Kit.pop(b, Kit.monthPicker(day(), (d) => {
            t[key] = d instanceof Date ? Kit.isoDay(d) : "";
            Kit.popAway();
            show();
            saveTodos();
          }, { chips: Kit.DAY_CHIPS(day()), clear: true }));
        } }, lbl);
        const show = () => {
          lbl.textContent = t[key] ? `${said} ${Kit.day(day(), { weekday: false })}` : none;
          b.classList.toggle("empty", !t[key]);
        };
        show();
        return b;
      };
      const due = el("div", { class: "dates" },
        datePick("available", "Available", "Available now", "When the task shows as ready to work on"),
        datePick("due", "Due", "No due date", "When the task is due"));
      const row = el("div", { class: `todo${t.keep ? "" : " off"}` },
        el("input", { type: "checkbox", checked: t.keep, title: "Make it a task", onchange: (e) => { t.keep = e.target.checked; row.classList.toggle("off", !t.keep); saveTodos(); } }),
        text, proj, due, whoPick(t),
        // Open tasks it may already be: one chosen is linked instead of a new task made.
        t.matches && t.matches.length ? el("div", { class: "who matches" }, "Might already be: ",
          ...t.matches.map((m) => el("button", { class: "t-btn small", title: "Use this open task instead of making a new one",
            onclick: () => { t.task = m.id; t.chosen = true; t.keep = true; saveTodos().then(draw); } }, `${m.title}${dueSaid(m.due)}`))) : null);
      parts.push(row);
    });
    parts.push(el("button", { class: "t-btn small", onclick: () => { todos.push({ key: `n${Date.now()}`, text: "", who: "", project: "", due: "", keep: true }); d.todos = todos; draw(); } }, "Add a todo"));
    // Yours, from the meeting page: into the meeting's section of the daily note, above what was decided.
    if (typeof d.notes === "string" && d.notes.trim()) {
      let soon = null;
      const host = el("div", { class: "notes-editor field-editor" });
      requestAnimationFrame(() => field(host, d.notes, { outline: true, placeholder: "Notes",
        onChange: (v) => { clearTimeout(soon); soon = setTimeout(() => edit({ notes: v }), 500); } }));
      parts.push(el("h3", {}, "Your notes"), host, el("p", { class: "hint" }, "In the daily note, above what was decided"));
    }
    $("main").replaceChildren(...parts);
  }

  // ---------------------------------------------------------------- told to Morgan

  // What you told Morgan about this draft and what it changed; the words it read are never here.
  let telling = "";   // what was just told, while Morgan reads
  function drawAsk() {
    const ok = !!d && d.state === "ready";
    $("ask").hidden = !d || d.state === "failed";
    $("tell-text").disabled = !ok || !!telling;
    $("tell-go").disabled = !ok || !!telling;
    const log = (d && d.chat) || [];
    $("said").replaceChildren(...log.flatMap((c) => [el("div", { class: "you" }, c.said), el("div", { class: "morgan" }, el("b", {}, "Morgan: "), c.reply)]),
      ...(telling ? [el("div", { class: "you" }, telling), el("div", { class: "morgan" }, el("b", {}, "Morgan: "), "Reading the meeting…")] : []));
    $("said").scrollTop = $("said").scrollHeight;
  }
  $("tell").addEventListener("submit", async (e) => {
    e.preventDefault();
    const said = $("tell-text").value.trim();
    if (!d || !said || telling) return;
    const id = d.id;
    telling = said;
    drawAsk();
    try {
      await saving;
      const x = await api("POST", `/listenings/${enc(id)}/revise`, { said });
      $("tell-text").value = "";
      telling = "";
      drafts = drafts.map((y) => (y.id === id ? x : y));
      if (d && d.id === id) { d = x; draw(); } else drawAsk();
    } catch (err) {
      telling = "";
      drawAsk();
      failed(err);
    }
  });

  // Each change kept as it is made, in order: a draft closed half-reviewed is there as you left it.
  function edit(patch) {
    if (!d) return;
    const id = d.id;
    saving = saving.then(() => api("PATCH", `/listenings/${enc(id)}`, patch)).then((x) => {
      if (d && d.id === id) {
        const redraw = "event" in patch || "people" in patch || "room" in patch || "agenda" in patch || "projects" in patch;
        d = x;
        drafts = drafts.map((y) => (y.id === id ? x : y));
        if (redraw) draw();
      }
      say("");
    }).catch(failed);
    return saving;
  }


  $("approve").addEventListener("click", async () => {
    if (!d) return;
    const id = d.id;
    // Whatever was being typed in, kept first.
    document.activeElement && document.activeElement.blur();
    say("Approving…");
    try {
      await saving;
      const r = await api("POST", `/listenings/${enc(id)}/approve`);
      d = null;
      say(`In the daily note for ${r.day}${r.tasks ? `, with ${r.tasks} task${r.tasks === 1 ? "" : "s"}` : ""}`);
      await load();
    } catch (e) { failed(e); }
  });
  $("discard").addEventListener("click", (e) => {
    // Notes of yours in it: kept, or not, as you say.
    if (d && d.notes && d.notes.trim()) {
      if (Kit.openedBy() === e.currentTarget) { Kit.popAway(); return; }
      const go = (keep) => api("DELETE", `/listenings/${enc(d.id)}${keep ? "?notes=keep" : ""}`).then(() => { d = null; say(keep ? "Discarded; your notes are in the daily note" : "Discarded"); return load(); }).catch(failed);
      Kit.menu(e.currentTarget, [{ label: "Discard, but keep my notes", act: () => go(true) }, { label: "Discard it all, my notes too", act: () => go(false) }]);
      return;
    }
    if (!d || !Kit.ask(e.currentTarget, { key: `discard:${d.id}`, ask: "Discard it? Nothing of it is kept." })) return;
    api("DELETE", `/listenings/${enc(d.id)}`).then(() => { d = null; say("Discarded"); return load(); }).catch(failed);
  });
  $("back").addEventListener("click", () => { d = null; draw(); });

  $("grow").addEventListener("click", () => bridge && bridge.grow());
  $("close").addEventListener("click", () => bridge && bridge.closeWindow());
  $("grow").innerHTML = Icons.grow();
  $("grow").title = "Open as a window";
  $("grow").hidden = WINDOW;
  $("close").innerHTML = Icons.close();
  $("close").title = "Close";
  $("close").hidden = !WINDOW;
  document.addEventListener("pointerdown", (e) => { if (!WINDOW && e.target === document.documentElement && bridge && surface.up) bridge.file(); });
  window.pressedAt = Surface.outside(() => !WINDOW && surface.up && bridge);
  // Escape puts the panel away, once nothing in it wanted it (a pop-up, a search to clear).
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented && !WINDOW && bridge && surface.up) { e.preventDefault(); bridge.file(); } });
  for (const t of ["pointerdown", "keydown", "wheel"]) addEventListener(t, () => bridge && bridge.activity(), { capture: true, passive: true });

  function how() {
    const m = surface.motion || {};
    return { kind: m.motion, speed: m.speed, edge: "top", flush: false, viewport: surface.viewport, shown: () => bridge && bridge.drawn() };
  }
  function onState(s) {
    const was = surface;
    surface = s;
    if (WINDOW) return;
    if (s.up && (!was.up || s.chosen !== was.chosen)) {
      if (!was.up) Motion.arrive(document.body, how());
      d = null;
      if (bridge) load(s.chosen || "");
    }
  }
  Surface.connect({ onState }).then((b) => {
    bridge = b;
    b.coreReply.connect((text) => asked.reply(JSON.parse(text)));
    b.leave.connect(() => {
      if (WINDOW) return;
      surface = { ...surface, up: false };
      clearTimeout(poll);
      const going = Motion.leave(document.body, how());
      if (going) going.onfinish = () => bridge.left(); else bridge.left();
    });
    if (WINDOW || surface.up) load(surface.chosen || "");
  });
})();
