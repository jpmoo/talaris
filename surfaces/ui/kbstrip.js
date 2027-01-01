// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The on-screen keyboard's strip, and its writing block (kbstrip.py). The strip: what is being typed, finished, each
// to be tapped. The block: written in with a pen or a finger, one at a time.
//
// **Never waited on.** What is written is read from the moment the pen lifts, a stroke more asking again; once you have
// paused, the box is cleared at once and its words go in when they are read, in the order they were written.

"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const PAUSES = [500, 800, 1200, 2000], PAUSE_KEY = "talaris.writing.pause";
  const READ_MS = 180;
  const KEY = { enter: 28, backspace: 14 };
  let bridge = null, state = {};
  let pause = PAUSES.includes(Number(localStorage.getItem(PAUSE_KEY))) ? Number(localStorage.getItem(PAUSE_KEY)) : 800;

  // ---------------------------------------------------------------- the strip

  let drawn = "";
  function draw() {
    document.body.classList.toggle("writing", Boolean(state.writing));
    document.body.classList.toggle("private", Boolean(state.private));
    $("mode").innerHTML = state.writing ? Icons.keyboard() : Icons.pen();
    $("mode").setAttribute("aria-label", state.writing ? "Keys" : "Write");
    const words = state.words || [], now = JSON.stringify(words);
    if (now === drawn) return;
    drawn = now;
    $("words").replaceChildren(...words.map((p) => {
      const b = document.createElement("button");
      b.className = `word${p.kind === "word" ? "" : " thing"}`;
      b.textContent = p.text;
      b.addEventListener("click", async () => {
        // Words on their way in first: they are what it finishes. Written and not typed yet is part of it too, and
        // cleared with it.
        await settled();
        bridge.take(JSON.stringify(p), soFar);
        clear();
      });
      return b;
    }));
    $("words").scrollLeft = 0;
  }
  $("mode").addEventListener("click", () => { if (state.writing) commit(); bridge.writing(!state.writing); });

  // ---------------------------------------------------------------- the block

  const pad = $("ink"), ctx = pad.getContext("2d");
  let strokes = [], pen = null, writing = 0;  // `writing`: which box of words this is
  let readTimer = 0, pauseTimer = 0;
  let latest = null;    // {count, words: Promise}: what is in the box as last read
  let soFar = "";
  const waiting = new Map();
  let asks = 0;
  const queue = [];     // boxes cleared and not typed yet, in order
  let typing = false;

  function size() {
    const r = pad.getBoundingClientRect(), d = devicePixelRatio || 1;
    if (!r.width || (pad.width === Math.round(r.width * d) && pad.height === Math.round(r.height * d))) return;
    pad.width = Math.round(r.width * d); pad.height = Math.round(r.height * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ink();
  }
  new ResizeObserver(size).observe(pad);

  function line(c, s, width) {
    c.lineWidth = width; c.lineCap = c.lineJoin = "round";
    c.beginPath();
    c.moveTo(s[0][0], s[0][1]);
    if (s.length === 1) c.lineTo(s[0][0] + 0.1, s[0][1]);
    for (let i = 1; i < s.length - 1; i++) c.quadraticCurveTo(s[i][0], s[i][1], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2);
    if (s.length > 1) c.lineTo(s[s.length - 1][0], s[s.length - 1][1]);
    c.stroke();
  }
  function ink() {
    ctx.clearRect(0, 0, pad.width, pad.height);
    ctx.strokeStyle = getComputedStyle(document.body).color;
    for (const s of pen ? [...strokes, pen.stroke] : strokes) line(ctx, s, 3);
  }
  const say = (text) => { soFar = text; $("reading").textContent = text; bridge.pending(text); };
  function clear() {
    clearTimeout(readTimer); clearTimeout(pauseTimer);
    strokes = []; pen = null; latest = null; writing++;
    ink();
    if (soFar) { soFar = ""; $("reading").textContent = ""; }
  }

  /** The writing alone, black on white, no larger than its reader wants. */
  function picture(of) {
    const b = Strokes.box(of), M = 24, k = Math.min(1.5, 1000 / (b.w + 2 * M), 260 / (b.h + 2 * M));
    const c = document.createElement("canvas");
    c.width = Math.max(160, Math.round((b.w + 2 * M) * k)); c.height = Math.max(96, Math.round((b.h + 2 * M) * k));
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); // look: a picture to be read, never shown
    x.translate((c.width - b.w * k) / 2 - b.x0 * k, (c.height - b.h * k) / 2 - b.y0 * k);
    x.scale(k, k);
    x.strokeStyle = "#000"; // look: as above
    for (const s of of) line(x, s, 4);
    return c.toDataURL("image/png").split(",")[1];
  }
  function read() {
    if (!strokes.length) return Promise.resolve("");
    if (latest && latest.count === strokes.length) return latest.words;
    const n = ++asks, mine = writing;
    const words = new Promise((ok) => waiting.set(n, ok));
    latest = { count: strokes.length, words };
    bridge.readThis(n, mine, picture(strokes));
    // One asked again meanwhile answers nothing, and says nothing.
    words.then((text) => { if (mine === writing && latest && latest.words === words && text) say(text); });
    return words;
  }

  /** You have paused: the box cleared, and its words typed when they are read, after any before them. */
  function commit() {
    clearTimeout(readTimer); clearTimeout(pauseTimer);
    if (!strokes.length) return;
    const entry = { words: read(), of: strokes };
    clear();
    queue.push(entry);
    type();
  }
  async function type() {
    if (typing) return;
    typing = true;
    while (queue.length) {
      const text = await queue[0].words;
      const entry = queue.shift();
      if (text) bridge.wrote(text);
      // Read by nobody: given back rather than lost, where nothing has been written since.
      else if (!strokes.length && !pen) { strokes = entry.of; ink(); $("reading").textContent = "?"; }
    }
    typing = false;
  }
  const settled = async () => { while (typing) await new Promise((ok) => setTimeout(ok, 30)); };
  /** A key by its button or its stroke: after what is written, which goes in first. */
  async function press(what) {
    if (what === "backspace" && strokes.length) return clear(), bridge.pending("");
    commit();
    await settled();
    if (what in KEY) bridge.key(KEY[what]);
    else bridge.mark(what);
  }

  const at = (e) => { const r = pad.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  pad.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    // One at a time. A hand resting does not move; what comes down after it is the pen.
    if (pen && !(pen.stroke.length < 4 && Strokes.box([pen.stroke]).w + Strokes.box([pen.stroke]).h < 10 && pen.id !== e.pointerId)) return;
    clearTimeout(readTimer); clearTimeout(pauseTimer);
    if ($("reading").textContent === "?") clear();
    pen = { id: e.pointerId, stroke: [at(e)], when: e.timeStamp, away: false };
    pad.setPointerCapture(e.pointerId);
    ink();
  });
  pad.addEventListener("pointermove", (e) => {
    if (!pen) return;
    // The hand's and the pen's numbers changed over: the one that goes on from where the pen was is the pen.
    if (e.pointerId !== pen.id) {
      if (!pen.away || !Strokes.follows(pen.stroke[pen.stroke.length - 1], at(e), 0, true)) return;
      pen.id = e.pointerId;
    }
    for (const m of e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) {
      const p = at(m);
      pen.away = !Strokes.follows(pen.stroke[pen.stroke.length - 1], p, m.timeStamp - pen.when, pen.away);
      if (pen.away) continue;
      pen.stroke.push(p);
      pen.when = m.timeStamp;
    }
    ink();
  });
  const up = (e) => {
    if (!pen || e.pointerId !== pen.id) return;
    const s = pen.stroke, r = pad.getBoundingClientRect();
    pen = null;
    if (e.type === "pointercancel") { ink(); return; }
    const key = Strokes.key(s, r.width, r.height, strokes);
    if (key) { ink(); press(key === "space" ? " " : key); return; }
    strokes.push(s);
    ink();
    readTimer = setTimeout(read, READ_MS);
    pauseTimer = setTimeout(commit, pause);
  };
  pad.addEventListener("pointerup", up);
  pad.addEventListener("pointercancel", up);

  const button = (body, label, act, cls = "") => {
    const b = document.createElement("button");
    b.innerHTML = body; b.className = cls; b.setAttribute("aria-label", label);
    b.addEventListener("click", () => act(b));
    return b;
  };
  const said = (ms) => `${ms / 1000} s`;
  $("row").append(
    button(Icons.undo(), "Undo stroke", () => {
      if (!strokes.length) return;
      strokes.pop(); latest = null;
      clearTimeout(readTimer); clearTimeout(pauseTimer);
      if (!strokes.length) { clear(); bridge.pending(""); return; }
      ink();
      readTimer = setTimeout(read, READ_MS); pauseTimer = setTimeout(commit, pause);
    }),
    ...[",", ".", "?", "!", "'", "-"].map((m) => button(m, m, () => press(m))),
    button("space", "Space", () => press(" "), "wide"),
    ...["@", ":"].map((m) => button(m, m, () => press(m))),
    button(said(pause), "Pause before it is typed", (b) => {
      pause = PAUSES[(PAUSES.indexOf(pause) + 1) % PAUSES.length];
      localStorage.setItem(PAUSE_KEY, String(pause));
      b.textContent = said(pause);
    }, "pause"),
    button(Icons.backspace(), "Backspace", () => press("backspace")),
    button(Icons.enter(), "New line", () => press("enter")),
  );
  $("row").querySelector(".pause").id = "pause";

  Surface.connect({
    onState: (s) => {
      if (state.writing && !s.writing) clear();
      state = s;
      draw();
      if (s.writing) requestAnimationFrame(size);
    },
  }).then((b) => {
    bridge = b;
    b.read.connect((n, text) => { const then = waiting.get(n); waiting.delete(n); if (then) then(text); });
  });
})();
