// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The meeting page (meeting.html; the core's live.ts): asked every few seconds how the meeting stands, and drawn again
// where it changed. The notes are the editor's, saved a moment after each change; they go into the daily note as they
// are when the meeting is approved.

"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const el = Kit.el;
  let bridge = null;
  let l = { up: false };       // the listener's: up, paused, busy, since (ms), held (s)
  let m = null;                // the meeting, as the core last told it
  const asked = Kit.core((id, method, path, body) => !!bridge && (bridge.core(id, method, path, body), true));
  const api = (method, path, body) => asked.call(method, path, body);
  const say = (text, error = false) => Kit.say($("msg"), text, error, 0);
  const failed = (e) => say(e.message, true);
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  // ---------------------------------------------------------------- the notes

  let ed = null, edFor = "", saved = "", timer = 0, saving = Promise.resolve();
  const editor = import("./editor.js");
  async function openNotes() {
    const id = m.id;
    if (edFor === id) return;
    edFor = id;
    const mod = await editor;
    if (edFor !== id || !m || m.id !== id) return;
    if (ed) ed.destroy();
    $("notes").replaceChildren();
    saved = m.notes;
    ed = mod.createEditor($("notes"), m.notes, { live: true, compact: true, outline: true, times: m.times || [], placeholder: "Notes",
      mentions: TalarisMentions(api, null), onOpenUrl: (u) => bridge && bridge.openUrl && bridge.openUrl(u),
      onChange: () => { clearTimeout(timer); timer = setTimeout(save, 500); drawAgenda(); } });
    ed.focus();
  }
  function save() {
    clearTimeout(timer);
    if (!ed || ed.text === saved || !edFor) return saving;
    const notes = ed.text, times = ed.times, id = edFor;
    saving = saving.then(() => api("PATCH", "/live", { id, notes, times })).then(() => { saved = notes; if ($("msg").classList.contains("err")) say(""); })
      // Not kept: said, and tried again.
      .catch((e) => { failed(new Error(`Your notes are not saved yet: ${e.message}`)); timer = setTimeout(save, 4000); });
    return saving;
  }
  window.talarisFlush = save;
  window.talarisBusy = () => true;
  for (const t of ["blur", "pagehide"]) addEventListener(t, save);
  document.addEventListener("visibilitychange", save);

  // ---------------------------------------------------------------- how it stands

  let polling = 0, asking = false;
  async function look() {
    clearTimeout(polling);
    if (asking) return;
    asking = true;
    try {
      const got = await api("GET", "/live");
      const was = m;
      m = got.on ? got : null;
      if (m) await openNotes();
      else if (was) { await save(); edFor = ""; }
      draw();
    } catch (e) { failed(e); }
    asking = false;
    polling = setTimeout(look, l.up || !m ? 3000 : 15000);
  }
  const change = (patch) => api("PATCH", "/live", { id: m.id, ...patch }).then(look).catch(failed);

  // Who may be chosen: whoever is here or was invited first, then everyone.
  let everyone = [];
  const readPeople = () => api("GET", "/listenings/choices").then((c) => { everyone = c.people.slice().sort((a, b) => a.name.localeCompare(b.name)); }).catch(() => {});
  function pickPerson(at, chosen, { voice = false, current = "", same = 0 } = {}) {
    if (Kit.openedBy() === at) { Kit.popAway(); return; }
    const spoken = new Set(m.voices.filter((v) => v.settled && v.person).map((v) => v.person));
    const near = m.people.filter((p) => p.here !== false && (voice ? p.id === current || !spoken.has(p.id) : p.here !== true));
    const ids = new Set(m.people.map((p) => p.id));
    const item = (p) => ({ label: p.name, on: p.id === current, act: () => chosen(p.id) });
    Kit.menu(at, [...near.map(item), ...(voice ? [{ label: "You", on: current === "me", act: () => chosen("me") }] : []),
      { label: "Someone new…", act: () => newName(at, chosen) },
      ...(voice ? [{ label: "Someone else", title: "No one to name", act: () => chosen("") }] : []),
      ...(same && sameChoices(same).length ? [{ label: "Same voice as…", title: "Two voices detected for one person: joined from now on", act: () => setTimeout(() => sameAs(at, same), 0) }] : []), "sep",
      ...(voice ? m.people.filter((p) => !near.includes(p)).map(item) : []), ...everyone.filter((p) => !ids.has(p.id)).map(item)],
      // A name typed that is no one's here: them, as someone new (a person card made for them at once: live.ts, `named`).
      { typed: (q) => ({ label: `Add “${q}”`, title: "Someone new, not among your people", act: () => chosen(`new:${q}`) }) });
  }
  // The other voices one may be said to be: heard the same way (in the room, or on the call).
  function sameChoices(n) {
    const v = m.voices.find((x) => x.n === n);
    return v ? m.voices.filter((x) => x.n !== n && x.channel === v.channel).sort((a, b) => a.n - b.n) : [];
  }
  const voiceLabel = (v) => (v.person === "me" ? "You" : v.name ? `${v.name}${v.settled ? "" : "?"} (Voice ${v.n})` : `Voice ${v.n}`);
  // One voice said to be another (live.ts, `sameAs`): joined, and kept so as more is heard.
  function sameAs(at, n) {
    if (Kit.openedBy() === at) Kit.popAway();
    Kit.menu(at, sameChoices(n).map((v) => ({ label: voiceLabel(v), act: () => {
      Kit.say($("msg"), `Voice ${n} joined to ${voiceLabel(v)}`, false, 6000);
      change({ same: { n, as: v.n } });
    } })));
  }
  function newName(at, chosen) {
    const input = el("input", { type: "text", placeholder: "Their name", spellcheck: "false" });
    const go = () => { const v = input.value.trim(); Kit.popAway(); if (v) chosen(`new:${v}`); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    Kit.pop(at, el("div", { class: "newname" }, input, el("button", { class: "t-btn primary", onclick: go }, "Add")));
    input.focus();
  }

  // ---------------------------------------------------------------- drawing

  /** Drawn only where it changed, and not under a menu open from it. */
  const drawn = new Map();
  function put(id, key, make) {
    const k = JSON.stringify(key);
    if (drawn.get(id) === k || (Kit.openedBy() && $(id).contains(Kit.openedBy()))) return;
    drawn.set(id, k);
    $(id).replaceChildren(...make());
  }
  // Heard and told a few seconds after it is said: "speaking now" is the last moments.
  const NOW_MS = 12_000;
  // How many people are here (live.ts, `room`): the voices joined, the most alike first, until there are no more.
  $("room").addEventListener("change", (e) => {
    if (!m) return;
    const want = Math.max(0, parseInt(e.target.value, 10) || 0);
    if (want) Kit.say($("msg"), "Gathering voices…", false, 4000);
    change({ room: want || null });
  });
  function drawRoom() {
    const box = $("room");
    box.placeholder = String(m.voices.length || "");
    if (document.activeElement !== box) box.value = m.room ? String(m.room) : "";
    box.title = m.room ? "How many people are here: the voices are kept to this many. Raise it when someone arrives; clear it to see them as detected"
      : `${m.voices.length} voice${m.voices.length === 1 ? "" : "s"} detected${m.expected ? `, ${m.expected} expected` : ""}. How many people are actually here, you included?`;
  }
  function drawVoices() {
    drawRoom();
    const rows = m.voices.slice().sort((a, b) => a.n - b.n).map((v) => ({ ...v, now: l.up && !l.paused && Date.now() - v.last < NOW_MS,
      mins: v.seconds < 60 ? `${Math.round(v.seconds / 10) * 10 || 10} s` : `${Math.round(v.seconds / 60)} min` }));
    put("voices", rows.map((v) => [v.n, v.person, v.name, v.settled, v.now, v.mins, v.now ? 0 : clock(v.last), v.channel]), () => {
      if (!rows.length) return [el("p", { class: "quiet" }, l.paused ? "Paused" : "No one yet")];
      return rows.map((v) => {
        const told = `${v.mins}${v.channel === "call" ? " · on the call" : ""}${v.now ? " · speaking now" : ` · last at ${clock(v.last)}`}`;
        const set = (person) => change({ voice: { n: v.n, person } });
        const cls = `voice${v.now ? " now" : ""}`;
        if (v.settled) {
          const row = el("div", { class: `${cls} known`, title: "Press if it is someone else", onclick: (e) => pickPerson(e.currentTarget, set, { voice: true, current: v.person, same: v.n }) },
            el("span", { class: "lamp" }), el("div", { class: "who" }, el("div", { class: "name" }, v.name || `Voice ${v.n}`), el("small", {}, told)));
          return row;
        }
        const sure = v.person
          ? [el("button", { class: "t-btn small", onclick: () => set(v.person) }, "Yes"), el("button", { class: "t-btn small", onclick: (e) => pickPerson(e.currentTarget, set, { voice: true, same: v.n }) }, "No…")]
          : [el("button", { class: "t-btn small", onclick: (e) => pickPerson(e.currentTarget, set, { voice: true, same: v.n }) }, "Who?")];
        return el("div", { class: `${cls} ask` }, el("span", { class: "lamp" }),
          el("div", { class: "who" }, el("div", { class: "name" }, v.person ? (v.person === "me" ? "You?" : `${v.name}?`) : `Voice ${v.n}`), el("small", {}, told)), el("div", { class: "acts" }, ...sure));
      });
    });
  }
  // Whoever is speaking just now: asked who, with the likeliest guess, until you say.
  function drawSpeaking() {
    const now = m.voices.filter((v) => l.up && !l.paused && Date.now() - v.last < NOW_MS).sort((a, b) => b.last - a.last)[0];
    const box = $("speaking");
    box.hidden = !now;
    if (!now) { drawn.delete("speaking"); return; }
    const set = (person) => change({ voice: { n: now.n, person } });
    const label = now.person === "me" ? "You" : now.name || (now.person ? "" : `Voice ${now.n}`);
    put("speaking", [now.n, now.person, now.name, now.settled], () => {
      box.classList.toggle("known", now.settled);
      box.onclick = now.settled ? (e) => pickPerson(e.currentTarget, set, { voice: true, current: now.person, same: now.n }) : null;
      box.title = now.settled ? "Press if it is someone else" : "";
      if (now.settled) return [el("div", { class: "row" }, el("span", { class: "lamp" }), el("span", { class: "guess" }, `${label} speaking`))];
      const ask = (e) => { e.stopPropagation(); pickPerson(e.currentTarget, set, { voice: true, same: now.n }); };
      return [el("div", { class: "q" }, "Who is speaking now?"),
        el("div", { class: "row" }, el("span", { class: "lamp" }),
          el("span", { class: "guess" }, now.person ? `${label}?` : `Voice ${now.n}`),
          ...(now.person ? [el("button", { class: "t-btn small primary", onclick: () => set(now.person) }, "Yes"), el("button", { class: "t-btn small", onclick: ask }, "No…")]
            : [el("button", { class: "t-btn small", onclick: ask }, "Who?")]))];
    });
  }

  // Morgan beside the meeting: what it said by itself and what it answered, in order; its running notes below.
  const KIND = { topic: "New subject", hanging: "Left hanging", decided: "Settled", task: "Taken on" };
  let waiting = "";
  // Morgan writes of each voice by its number ("Voice 2"): shown as a chip with whoever it has been said to be (a guess
  // with a "?"), pressed to name it or put it right. A number gathered into another since is said plainly.
  const whoIs = () => m.voices.map((v) => [v.n, v.person, v.name, v.settled]);
  // `where`: which of Morgan's lines this is ({in: "point", section, point} | {in: "remark" | "answer", at}), so that one
  // mention alone can be put right.
  function chipped(text, where) {
    const out = [];
    let at = 0, nth = 0;
    for (const hit of String(text).matchAll(/\bVoice (\d+)\b/g)) {
      if (hit.index > at) out.push(text.slice(at, hit.index));
      const n = Number(hit[1]), v = m.voices.find((x) => x.n === n), k = nth++;
      // Who said this one thing, alone: their name written in place of the voice here.
      const justHere = (anchor) => pickPerson(anchor, (person) => api("PATCH", "/live", { id: m.id, mention: { ...where, text, nth: k, person } }).then((r) => {
        // The voice behind it put right too, with what sounds like it (live.ts, moveTurnsOf): said how much.
        if (r && r.moved && r.moved.turns) {
          const who = person === "me" ? "yours" : person.startsWith("new:") ? `${person.slice(4)}'s`
            : `${(m.people.find((x) => x.id === person) || everyone.find((x) => x.id === person) || { name: "theirs" }).name}'s`;
          const mins = r.moved.seconds < 60 ? `${r.moved.seconds} s` : `about ${Math.round(r.moved.seconds / 60)} min`;
          Kit.say($("msg"), `${r.moved.turns} stretch${r.moved.turns === 1 ? "" : "es"}, ${mins}, now ${who}`, false, 8000);
        }
        return look();
      }).catch(failed), { voice: true });
      if (!v) {
        out.push(el("button", { class: "chip gone", title: "This voice has since been joined to another. Press to say who said this",
          onclick: (e) => justHere(e.currentTarget) }, hit[0]));
      } else {
        const name = v.person === "me" ? "You" : v.name;
        const label = v.person && name ? (v.settled ? name : `${name}?`) : hit[0];
        out.push(el("button", { class: `chip${v.settled ? " named" : ""}`, title: `Voice ${n}. Press to say who: here, or everywhere`,
          onclick: (e) => {
            const anchor = e.currentTarget;
            if (Kit.openedBy() === anchor) { Kit.popAway(); return; }
            Kit.menu(anchor, [
              { label: "Just this mention…", act: () => setTimeout(() => justHere(anchor), 0) },
              { label: `Everywhere ${label === hit[0] ? hit[0] : `${label} (Voice ${n})`} is…`,
                act: () => setTimeout(() => pickPerson(anchor, (person) => change({ voice: { n, person } }), { voice: true, current: v.person || "" }), 0) },
              ...(sameChoices(n).length ? [{ label: `${hit[0]} is the same voice as…`, act: () => setTimeout(() => sameAs(anchor, n), 0) }] : []),
            ]);
          } }, label));
      }
      at = hit.index + hit[0].length;
    }
    if (at < String(text).length) out.push(String(text).slice(at));
    return out;
  }

  function drawMorgan() {
    const p = m.panel || { sections: [], remarks: [], asked: [], covered: [], quiet: false, following: false, error: "", behind: 0 };
    $("quiet").textContent = p.quiet ? "Quiet" : "Speaks up";
    $("quiet").classList.toggle("primary", p.quiet);
    const items = [...p.remarks.map((r) => ({ at: r.at, kind: r.kind, text: r.text })), ...p.asked.flatMap((a) => [{ at: a.at - 1, mine: true, text: a.q }, { at: a.at, text: a.a, answer: true }])].sort((a, b) => a.at - b.at);
    const had = drawn.get("log");
    put("log", [items, waiting, p.error, whoIs()], () => {
      const out = items.map((x) => (x.mine ? el("div", { class: "said mine" }, x.text)
        : el("div", { class: "said" }, el("small", {}, `${x.kind ? `${KIND[x.kind] || "Note"} · ` : ""}${clock(x.at)}`), ...chipped(x.text, { in: x.answer ? "answer" : "remark", at: x.at }))));
      if (waiting) out.push(el("div", { class: "said mine" }, waiting), el("div", { class: "said waiting" }, "Thinking…"));
      if (p.error) out.push(el("p", { class: "quiet" }, p.error));
      if (!out.length) out.push(el("p", { class: "quiet" }, p.quiet ? "Quiet. Ask anything" : "Morgan speaks up for a new subject or something left hanging. Ask anything"));
      return out;
    });
    // Something new: the latest shown.
    if (drawn.get("log") !== had) $("log").scrollTop = $("log").scrollHeight;
    $("sofar-part").hidden = !p.sections.length;
    $("behind").textContent = p.following ? "updating…" : "";
    put("sofar", [p.sections, whoIs()], () => p.sections.map((x, i) => el("div", {}, el("h4", {}, ...chipped(x.title, { in: "title", section: i })),
      el("ul", {}, ...x.points.map((t, j) => el("li", {}, ...chipped(t, { in: "point", section: i, point: j })))))));
  }
  $("quiet").addEventListener("click", () => m && change({ quiet: !(m.panel && m.panel.quiet) }));
  $("ask").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("question").value.trim();
    if (!q || !m || waiting) return;
    waiting = q;
    $("question").value = "";
    drawMorgan();
    api("POST", "/live/ask", { id: m.id, q }).catch((err) => { $("question").value = q; failed(err); }).finally(() => { waiting = ""; look(); });
  });

  function drawPeople() {
    $("count").textContent = m.expected ? `${m.expected}, you included` : "";
    const list = m.people.filter((p) => p.name);
    put("people", list, () => (list.length ? list.map((p) => el("button", { class: `person ${p.here === true ? "yes" : p.here === false ? "no" : "maybe"}`,
      title: p.here === true ? "Here. Press if not" : p.here === false ? "Not here. Press if so" : "Invited. Press if here, again if not",
      onclick: () => change({ here: { [p.id]: p.here !== true } }) },
      el("span", { class: "tick" }, p.here === true ? "✓" : p.here === false ? "×" : "·"), el("span", { class: "nm" }, p.name)))
      : [el("p", { class: "quiet" }, "No one invited")]));
  }
  // A line of the agenda, pressed: a heading in the notes for what comes next; gray once it is there.
  function drawAgenda() {
    if (!m) return;
    const lines = m.agenda || [], text = ed ? ed.text : "";
    $("agenda-part").hidden = !lines.length;
    const covered = new Set((m.panel && m.panel.covered) || []), marks = m.marks || {};
    // Each item done or skipped as you say, or ticked by Morgan when it has come up (until you say otherwise).
    const state = (x) => marks[x] || (covered.has(x) ? "heard" : "open");
    const SIGN = { done: "✓", heard: "✓", skipped: "–", open: "" };
    const TIP = { done: "Done", heard: "Morgan heard it come up", skipped: "Skipped", open: "Not yet" };
    const markMenu = (at, x) => {
      if (Kit.openedBy() === at) { Kit.popAway(); return; }
      const now = marks[x] || "";
      const set = (mark) => change({ agenda: { item: x, mark } });
      Kit.menu(at, [{ label: "Done", on: now === "done", act: () => set("done") }, { label: "Skipped", on: now === "skipped", act: () => set("skipped") },
        { label: "Not yet", on: now === "open" || (!now && !covered.has(x)), act: () => set(covered.has(x) ? "open" : null) },
        ...(now && covered.has(x) ? ["sep", { label: "As Morgan heard it", title: "Ticked, as it has come up", act: () => set(null) }] : [])], { dots: true });
    };
    put("agenda", lines.map((x) => [x, text.includes(`## ${x}`), state(x)]), () => lines.map((x) => {
      const s = state(x);
      return el("div", { class: `agenda-row ${s}` },
        el("button", { class: "mark", title: `${TIP[s]}. Press to mark it done or skipped`, onclick: (e) => markMenu(e.currentTarget, x) }, SIGN[s]),
        el("button", { class: `item${text.includes(`## ${x}`) ? " used" : ""}`, title: "Make it a heading in your notes", onclick: () => { if (ed) ed.append(`## ${x}\n`); } }, x));
    }));
  }
  function drawTitle() {
    const c = m && m.event >= 0 ? m.candidates[m.event] : null;
    $("title").textContent = m ? (c ? c.title : "Meeting") : "Meeting";
    $("title").disabled = !m || !m.candidates.length;
    $("title").title = m && m.candidates.length ? `${c ? `${clock(c.start)}–${clock(c.end)} · ${c.source}. ` : ""}Press to choose another` : "";
  }
  $("title").addEventListener("click", (e) => {
    if (Kit.openedBy() === e.currentTarget) { Kit.popAway(); return; }
    Kit.menu(e.currentTarget, [...m.candidates.map((c, i) => ({ label: c.title, sub: `${clock(c.start)}–${clock(c.end)} · ${c.source}`, on: i === m.event, act: () => change({ event: i }) })),
      "sep", { label: "None of these", on: m.event < 0, act: () => change({ event: -1 }) }]);
  });
  function drawClock() {
    const s = Math.max(0, Math.floor((Date.now() - l.since) / 1000)), two = (n) => String(n).padStart(2, "0");
    $("clock").classList.toggle("on", l.up && !l.paused);
    $("clock").hidden = !l.up;
    $("clock").textContent = !l.up ? "" : `${l.paused ? "Paused" : s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`}${l.held ? ` · holding ${Math.max(1, Math.round(l.held / 60))} min for Morgan` : ""}`;
  }
  setInterval(() => { drawClock(); if (m) { drawVoices(); drawSpeaking(); } }, 1000);
  function draw() {
    drawClock();
    drawTitle();
    $("main").hidden = !m;
    $("off").hidden = !!m;
    $("why").textContent = l.busy ? "Stopped. The draft is being made" : l.up ? "Beginning…" : "No meeting is being listened to";
    $("start").hidden = l.up || l.busy;
    $("pause").hidden = $("stop").hidden = !l.up;
    $("pause").textContent = l.paused ? "Go on" : "Pause";
    if (!m) return;
    drawVoices();
    drawSpeaking();
    drawMorgan();
    drawPeople();
    drawAgenda();
  }

  $("add").innerHTML = Icons.plus();
  $("add").addEventListener("click", (e) => pickPerson(e.currentTarget, (id) => change({ here: { [id]: true } })));
  $("pause").addEventListener("click", () => bridge && bridge.listen(l.paused ? "on" : "pause"));
  $("stop").addEventListener("click", () => save().then(() => bridge && bridge.listen("stop")));
  $("start").addEventListener("click", () => bridge && bridge.listen("start"));
  $("close").innerHTML = Icons.close();
  $("close").addEventListener("click", () => save().then(() => bridge && bridge.closeWindow()));

  Surface.connect({ onState: (s) => { l = s.listening || l; draw(); if (bridge) look(); } }).then((b) => {
    bridge = b;
    b.coreReply.connect((text) => asked.reply(JSON.parse(text)));
    readPeople();
    look();
  });
})();
