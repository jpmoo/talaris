// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Morgan's pages: where its brain is, the assistant, models, voice, memory, reminders, connections, its log. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Morgan`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Morgan = (() => {
  // ---------------------------------------------------------------- Morgan
  //
  // Morgan's own settings, read from Morgan and changed there (heymorgan's admin
  // ops). Every question is answered later (morganReply): tidying memory or a
  // restart can take minutes, and the page must not wait on them. Nothing here
  // opens a popup of the engine's own — no select, date or file inputs — since a
  // layer surface cannot hold those windows; choices are chips, segs and menus
  // built in the page.

  const morganWaiting = new Map();
  let morganNext = 0;
  /** One admin op; resolves with its reply, ok or not. */
  function morgan(op, args = {}) {
    return new Promise((done) => {
      const id = `m${++morganNext}`;
      morganWaiting.set(id, done);
      shared.bridge.morganAsk(id, JSON.stringify({ op, args }));
    });
  }
  function onMorganReply(text) {
    let r;
    try { r = JSON.parse(text); } catch { return; }
    const done = morganWaiting.get(r.id);
    morganWaiting.delete(r.id);
    if (done) done(r.reply || { ok: false, error: "No answer" });
  }

  const MG_TABS = [["where", "Where"], ["assistant", "Assistant"], ["models", "Models"], ["voice", "Voice"], ["camera", "Camera"], ["memory", "Memory"],
    ["reminders", "Reminders"], ["connections", "Connections"], ["log", "Log"]];
  let mgTab = "where";
  // Which drawing is current: an answer to an older one (another sub-page since) is dropped.
  let mgTurn = 0;
  let mgLive = () => false;

  // Not running is said once, at the top, with a way to ask again — not on every row.
  const isDown = (r) => !r.ok && /^Morgan is not running/.test(r.error || "");
  function mgDown(why) {
    $("mg-down").hidden = !why;
    $("mg-down-why").textContent = why || "";
    if (why) $("morgan-body").replaceChildren();
  }
  $("mg-again").addEventListener("click", () => loadMorgan());

  async function ask(op, args) {
    const r = await morgan(op, args);
    if (isDown(r)) mgDown(r.error);
    return r;
  }

  /** A first read that failed: said in the page (or in the banner, when Morgan is down). */
  function failed(r) {
    if (r.ok) return false;
    if (!isDown(r)) mgBody(el("p", { class: "note err" }, r.error || "Morgan did not answer"));
    return true;
  }
  const mgBody = (...kids) => $("morgan-body").replaceChildren(...kids);

  /** A change: said when it fails, its reply handed on when not. */
  async function change(op, args, said) {
    const r = await ask(op, args);
    if (!r.ok) { if (!isDown(r)) say(r.error || "Morgan did not take it", true); return null; }
    if (said) say(said);
    return r;
  }

  /** A config.set; a restart is Morgan's to say, and the page is read again after it. */
  async function setConfig(values) {
    const r = await change("config.set", { values });
    if (!r) return;
    say(r.restart ? "Saved — Morgan is restarting" : "Saved");
    setTimeout(() => loadMorgan(true), r.restart ? 3000 : 0);
  }

  function loadMorgan(keep = false) {
    mgDown("");
    // Not installed: the page says what Morgan needs, rather than having nowhere to say it.
    $("mg-tabs").closest(".mg-tabs").hidden = !shared.morganHere;
    if (!shared.morganHere) {
      mgBody(el("p", { class: "note" }, "Morgan is a separate install: heymorgan, which runs alongside Talaris. Once it is installed, its settings are here."),
        el("p", { class: "about-link" }, el("a", { href: "https://github.com/jpmoo/heymorgan" }, "github.com/jpmoo/heymorgan")));
      return;
    }
    seg("mg-tabs", MG_TABS, mgTab, (t) => { mgTab = t; loadMorgan(); });
    const turn = ++mgTurn;
    mgLive = () => turn === mgTurn && $("morgan").classList.contains("on");
    if (!keep) mgBody(el("p", { class: "note" }, "Reading…"));
    MG_PAGES[mgTab]();
  }

  function mgRow(name, hint, ...controls) {
    return el("div", { class: "row" }, el("span", { class: "name" }, name, ...(hint ? [el("small", {}, hint)] : [])), el("span", { class: "what" }, ...controls));
  }
  function mgInput(value, attrs = {}) {
    const input = el("input", { type: "text", spellcheck: "false", autocomplete: "off", ...attrs });
    input.value = value ?? "";
    return input;
  }
  /**
   * A number, in the theme: − and + either side of the figure, never the
   * engine's own spinner (which wears the system's look, not Talaris's). Wraps
   * an input so a form reads `.value` from it as from any other.
   */
  function stepper(input, { min = -Infinity, max = Infinity, step = 1 } = {}) {
    input.type = "text";
    input.inputMode = "numeric";
    input.classList.add("step-n");
    const nudge = (by) => {
      const n = Number(input.value === "" ? (Number.isFinite(min) ? min : 0) : input.value) + by;
      if (Number.isNaN(n)) return;
      input.value = String(Math.min(max, Math.max(min, n)));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp") { e.preventDefault(); nudge(step); }
      if (e.key === "ArrowDown") { e.preventDefault(); nudge(-step); }
    });
    const b = (label, by, title) => { const x = el("button", { class: "step-b", type: "button", title }, label); x.addEventListener("click", () => nudge(by)); return x; };
    return el("span", { class: "stepper" }, b("−", -step, "Less"), input, b("+", step, "More"));
  }

  /**
   * One of several, in the theme: a button showing the choice, opening a menu
   * of the rest — never the engine's own dropdown. `pick(value)` on choosing.
   */
  function dropdown(choices, current, pick) {
    let now = current;
    const btn = el("button", { class: "t-btn drop-b", type: "button" });
    const label = () => { btn.textContent = `${(choices.find(([v]) => v === now) || [now, now ?? "—"])[1]} ▾`; };
    label();
    // The kit's menu (kit.js): placed, kept on screen, put away by a press elsewhere or Escape; a press on the button again closes it.
    btn.addEventListener("click", () => {
      if (Kit.openedBy() === btn) { Kit.popAway(); return; }
      Kit.menu(btn, choices.map(([v, l]) => ({ label: l, on: v === now, act: () => { now = v; label(); pick(v); } })));
    });
    return btn;
  }

  /** A choice among a few, as the rest of Settings has them: in a row; many, as a menu. */
  function choiceOf(choices, current, pick) {
    const short = choices.length <= 4 && choices.reduce((n, [, l]) => n + String(l).length, 0) <= 60;
    if (!short) return dropdown(choices, current, pick);
    const host = el("span", {});
    let now = current;
    const draw = () => host.replaceChildren(segOf(choices, now, (v) => { now = v; draw(); pick(v); }));
    draw();
    return host;
  }

  function mgSwitch(on, flip, title = "") {
    const sw = el("button", { class: "switch" + (on ? " on" : ""), title });
    sw.addEventListener("click", () => flip(!sw.classList.contains("on"), sw));
    return sw;
  }
  const mgWhen = (t) => (t ? when(typeof t === "number" ? t : String(t)) : "");

  // ---------------------------------------------------------------- Morgan: where its brain is
  //
  // This computer is always a device: Morgan's ears, voice and face here. Its
  // brain — memory, models, Claude sign-in, the voices it knows — is either on
  // this computer too, or on another one this device reaches with a key. Either
  // way the device reaches it the same way, as one of however many devices it
  // has; only the address differs (docs/protocol.md §5 in heymorgan).

  let mgPlace = null; // client.get, for the Models page's word on whose models they are

  async function mgWhere() {
    const c = await ask("client.get");
    if (!mgLive() || failed(c)) return;
    mgPlace = c;
    // Asked of the brain itself (a brain's own machine with Talaris on it): its devices, nothing to switch.
    if (c.role === "server") {
      mgBody(el("p", { class: "note" }, "This is Morgan's brain. Its devices reach it with a key each."), ...await mgDevices(c));
      return;
    }
    const nowHere = c.brainHere;
    let pick = nowHere ? "here" : "elsewhere";
    const server = mgInput(nowHere ? "" : c.server, { placeholder: "home-server:8790" });
    const key = mgInput("", { type: "password", placeholder: c.hasKey && !nowHere ? "keep the current one" : "hc_… from the brain's Devices, or heymorgan devices add" });
    const device = mgInput(c.device, { placeholder: "laptop" });
    const card = (value, title, what) => el("button", { class: "mg-card" + (value === pick ? " on" : "") + (value === (nowHere ? "here" : "elsewhere") ? " now" : ""),
      onclick: () => { pick = value; draw(); } }, el("b", {}, title), el("small", {}, what));
    const confirmBox = el("div", { class: "kit-ask-box", hidden: "" });
    const devices = el("div", {});

    const draw = () => {
      const same = pick === (nowHere ? "here" : "elsewhere");
      const status = c.role === "local"
        ? el("p", { class: "note" }, "Morgan is wholly in one program here, as before it had devices. Keep its brain on this computer to set it up as a brain with this computer as its first device.")
        : el("p", { class: "note" + (c.connected ? "" : " err") },
          `${nowHere ? "On this computer" : `On ${c.server}`}; this computer is ${c.device} to it: ${c.connected ? "connected" : "can't reach it"}`);
      const go = el("button", { class: "t-btn", onclick: () => ready() }, same ? "Save" : "Switch");
      const parts = [
        el("div", { class: "mg-cards" },
          card("here", "On this computer", "Its memory, models and Claude sign-in here; other devices may use it too"),
          card("elsewhere", "On another computer", "A brain elsewhere, such as a home server; this computer is one of its devices")),
        status,
      ];
      if (pick === "elsewhere") {
        parts.push(mgRow("Brain", "Its address, host:port", server), mgRow("Access key", c.hasKey && !nowHere ? "One is kept; paste a new one to replace it" : "From the brain: its Devices, or heymorgan devices add", key));
      }
      parts.push(mgRow("This device", "Its name to the brain", device));
      // Choosing where it is already is nothing to do, but for a set-up that is not finished or a new address.
      if (!same || pick === "elsewhere" || c.role === "local") parts.push(el("div", { class: "row" }, el("span", { class: "name" }), el("span", { class: "what" }, go)));
      parts.push(confirmBox, el("p", { class: "note" }, "The Models, Claude and Voice settings are the brain's, wherever it is, and are changed there from here."), devices);
      mgBody(...parts);
    };

    const ready = () => {
      const args = pick === "here" ? { here: true, device: device.value.trim() } : { server: server.value.trim(), device: device.value.trim() };
      if (pick === "elsewhere") {
        if (!args.server) { say("The brain needs its address", true); return; }
        const k = key.value.trim();
        if (k && !k.startsWith("hc_")) { say("That is not a key a brain issued (they start hc_)", true); return; }
        if (!k && (!c.hasKey || nowHere)) { say("The brain needs a key: add this device in its Devices, or run heymorgan devices add there", true); return; }
        if (k) args.key = k;
      }
      // A restart, and a different set of memories: said first, done on a second press.
      const what = pick === "here"
        ? (nowHere ? "Morgan will set up its brain on this computer again, with a new key for this device."
          : `Morgan's brain will be on this computer, with the memories this computer kept before; what it learned on ${c.server} stays there.`)
        : nowHere ? `This device will use the brain on ${args.server}. The brain on this computer is stopped; its memories stay here for if it comes back.`
          : "Morgan will restart and reach the brain with these.";
      confirmBox.hidden = false;
      confirmBox.replaceChildren(el("p", { class: "note", style: "margin:0" }, what),
        el("div", { class: "data-buttons" },
          el("button", { class: "t-btn", onclick: () => { confirmBox.hidden = true; } }, "Cancel"),
          el("button", { class: "t-btn", onclick: () => doSwitch(args) }, pick === "here" ? "Keep it on this computer" : "Use that brain")));
    };

    const doSwitch = async (args) => {
      const r = await change("client.set", args);
      if (!r) return;
      say("Morgan is restarting…");
      mgBody(el("p", { class: "note" }, "Morgan is restarting…"));
      setTimeout(() => loadMorgan(), 6000);
    };
    draw();
    if (c.connected || c.role === "local") devices.replaceChildren(...await mgDevices(c));
  }

  /*
   * The devices that may reach the brain: a key each, connected or not, asked
   * of the brain wherever it is (`devices.*`). A new one's key is shown once,
   * with the line to run on it. One that hears its owner poorly can be taught
   * that voice there: it says each line to repeat, having no screen of its own.
   */
  async function mgDevices(c) {
    const r = await ask("devices.list");
    if (!mgLive()) return [];
    if (!r.ok) return [el("h3", {}, "Devices"), el("p", { class: "note err" }, r.error || "The brain did not say")];
    const box = el("div", {});
    const shown = el("div", {});
    const drawList = (list) => {
      const rows = (list.devices || []).map((d) => {
        const bits = [d.connected ? `connected${d.kind ? `, ${d.kind}` : ""}` : `last seen ${d.used ? mgWhen(d.used) : "never"}`];
        if ((d.ownVoices || []).length) bits.push(`its own voices: ${d.ownVoices.join(", ")}`);
        if (d.hearsPoorly) bits.push("hears you poorly");
        const mine = d.name === c.device;
        const controls = [];
        if (d.connected && (d.can || []).includes("voice")) {
          controls.push(el("button", { class: "t-btn", onclick: () => teach(d.name) }, d.hearsPoorly ? "Teach it your voice" : "Teach a voice there"));
        }
        if (!mine) controls.push(twiceBtn("Remove", "Remove it?", async () => { if (await change("devices.remove", { name: d.name }, `${d.name} removed`)) refresh(); }));
        return mgRow(`${d.name}${mine ? " (this one)" : ""}`, bits.join(" · "), ...controls);
      });
      box.replaceChildren(...(rows.length ? rows : [Kit.empty("No devices yet")]));
    };
    const refresh = async () => { const again = await ask("devices.list"); if (again.ok) drawList(again); };
    // Taught there, aloud: the device says each line, its person says it back.
    const teach = (deviceName) => {
      const who = mgInput("", { placeholder: "Whose voice?" });
      const go = async () => {
        const name = who.value.trim();
        if (!name) { say("Whose voice is it? Type a name first", true); return; }
        if (await change("voices.enroll", { name, device: deviceName, scope: deviceName === c.device ? "auto" : "device" })) {
          shown.replaceChildren(el("p", { class: "note" }, `${deviceName} will say six short lines; ${name} says each back. About a minute.`));
        }
      };
      who.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      shown.replaceChildren(mgRow(`Teach on ${deviceName}`, "Its person repeats what it says", who, el("button", { class: "t-btn", onclick: go }, "Start")));
    };
    drawList(r);
    const newName = mgInput("", { placeholder: "kitchen-dot" });
    const add = async () => {
      const name = newName.value.trim();
      if (!name) { say("A device needs a name", true); return; }
      const made = await change("devices.add", { name });
      if (!made) return;
      newName.value = "";
      const where = c.brainHere || c.role === "server" ? "<this computer's address>:8790" : c.server;
      shown.replaceChildren(el("p", { class: "note" }, `${made.name}'s key, shown only now. On ${made.name}, run:`),
        el("pre", { class: "mg-key" }, `heymorgan connect ${where} ${made.key} ${made.name}`));
      refresh();
    };
    newName.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
    const parts = [el("h3", {}, "Devices"), box, mgRow("Add a device", "Its key is shown once", newName, el("button", { class: "t-btn", onclick: add }, "Add")), shown];
    // A brain on a laptop lets in only that laptop's device unless it is told otherwise; a home server's says by its own setup.
    if ((c.brainHere || c.role === "server") && !r.housed) {
      parts.push(mgRow("Let other devices in", r.listen === "network" ? "Devices on the network may reach it, each with its key" : "Only this computer's own device reaches it now",
        mgSwitch(r.listen === "network", (on) => setConfig({ listen: on ? "network" : "local" }))));
    }
    return parts;
  }

  // ---------------------------------------------------------------- Morgan: the assistant

  async function mgAssistant() {
    const m = await ask("config.get");
    if (!mgLive() || failed(m)) return;
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const inputs = {
      name: mgInput(m.name), userName: mgInput(m.userName), wakeWord: mgInput(m.wakeWord), interruptWord: mgInput(m.interruptWord),
      followUpSeconds: el("input", {}), timeZone: mgInput(m.timeZone, { placeholder: here }),
      home: mgInput(m.home, { placeholder: "Portland, Maine — or 43.66, -70.26" }),
    };
    let units = m.weatherUnits || "auto";
    const unitsPick = choiceOf([["auto", "By time zone"], ["f", "°F"], ["c", "°C"]], units, (u) => { units = u; });
    inputs.followUpSeconds.value = m.followUpSeconds ?? "";
    // How she is (protocol 1.33); a brain older than that says nothing of it.
    let being = m.personality;
    const beingPick = being && choiceOf([["friendly", "Friendly"], ["flirty", "Flirty"], ["sarcastic", "Sarcastic"], ["proper", "Proper"]], being, (p) => { being = p; });
    const known = mgSwitch(!!m.knownVoicesOnly, (on, sw) => sw.classList.toggle("on", on));
    const save = async () => {
      const values = {};
      for (const [k, input] of Object.entries(inputs)) {
        let v = input.value.trim();
        if (String(m[k] ?? "") === v) continue;
        // For these an empty box turns it off (Morgan reads "" so); for the rest, empty is the default.
        if (v === "" && !["wakeWord", "interruptWord", "userName"].includes(k)) v = null;
        else if (k === "followUpSeconds") v = Number(v);
        values[k] = v;
      }
      const kv = known.classList.contains("on");
      if (kv !== !!m.knownVoicesOnly) values.knownVoicesOnly = kv;
      if (units !== (m.weatherUnits || "auto")) values.weatherUnits = units;
      if (being !== m.personality) values.personality = being;
      if (!Object.keys(values).length) { say("Nothing changed"); return; }
      setConfig(values);
    };
    mgBody(
      mgRow("Name", "What it answers to", inputs.name),
      mgRow("Your name", "What it calls you; empty, nothing", inputs.userName),
      ...(beingPick ? [mgRow("Personality", "Flirty and sarcastic only with you alone; Proper is business only", beingPick)] : []),
      mgRow("Wake word", "Empty turns it off", inputs.wakeWord),
      mgRow("Interrupt word", "Said while it speaks, stops it; empty turns it off", inputs.interruptWord),
      mgRow("Follow-up", "Seconds it listens after answering", stepper(inputs.followUpSeconds, { min: 0, max: 30 })),
      mgRow("Time zone", `Where you are; empty is this computer's, ${here}`, inputs.timeZone,
        el("button", { class: "t-btn", onclick: () => { inputs.timeZone.value = here; } }, "This computer's")),
      mgRow("Home", "The weather here when a device cannot say where it is (a speaker); with Location on, this computer says", inputs.home),
      mgRow("Weather in", "", unitsPick),
      mgRow("Known voices only", "Answer only voices it has been taught", known),
      el("div", { class: "row" }, el("span", { class: "name" }), el("span", { class: "what" },
        el("button", { class: "t-btn", onclick: save }, "Save to Morgan"), el("span", { class: "note", style: "margin:0" }, "Some changes restart Morgan for a moment"))));
  }

  // ---------------------------------------------------------------- Morgan: models

  async function mgModels() {
    const [m, account, place] = await Promise.all([ask("config.get"), ask("oracle.account"), mgPlace ? Promise.resolve(mgPlace) : ask("client.get")]);
    if (!mgLive() || failed(m)) return;
    if (place.ok) mgPlace = place;
    const savedUrl = (m.ollama || {}).url || "";
    const url = mgInput(savedUrl, { placeholder: "http://host:11434" });
    const models = el("div", {});
    let listedFrom = savedUrl;

    // The chat and embedding models the server has, as chips; picking one saves it
    // (with the address it came from, when that is not the one saved).
    const chips = (list, current, key, strip) => el("div", { class: "mg-chips" }, ...list.map((x) => {
      const name = strip ? x.name.replace(/:latest$/, "") : x.name;
      return el("button", { class: "chip" + (name === current ? " on" : ""), onclick: () => name !== current || listedFrom !== savedUrl
        ? setConfig({ [key]: name, ...(listedFrom !== savedUrl ? { "ollama.url": listedFrom } : {}) }) : null },
      name, el("small", {}, `${x.gb} GB`));
    }));
    const look = async () => {
      listedFrom = url.value.trim() || savedUrl;
      models.replaceChildren(el("p", { class: "note" }, "Looking…"));
      const r = await ask("ollama.models", { url: listedFrom });
      if (!mgLive()) return;
      if (!r.ok) { models.replaceChildren(el("p", { class: "note err" }, `Could not reach it: ${r.error}`)); return; }
      const chat = (m.ollama || {}).model, embed = m.embedModel;
      const missing = (list, name, strip) => name && !list.some((x) => (strip ? x.name.replace(/:latest$/, "") : x.name) === name)
        ? [el("p", { class: "note" }, `Set: ${name}, which this server does not have`)] : [];
      // The model that looks (Morgan's visionModel): the chat model unless one of its own is chosen — and a warning when what looks cannot see.
      const vision = m.visionModel || "";
      const chatSees = (r.chat || []).find((x) => x.name === chat);
      const blind = !vision && chatSees && chatSees.sees === false;
      const visionChips = el("div", { class: "mg-chips" },
        el("button", { class: "chip" + (!vision ? " on" : ""), onclick: () => vision ? setConfig({ visionModel: "" }) : null }, "Same as the chat model"),
        ...(r.vision || []).map((x) => el("button", { class: "chip" + (x.name === vision ? " on" : ""), onclick: () => x.name !== vision ? setConfig({ visionModel: x.name }) : null },
          x.name, el("small", {}, `${x.gb} GB`))));
      // How hard replies think (Morgan 1.20): the levels the chat model names, shown only where it has any.
      // A level it lacks is shown as Morgan sends it: On where it has only on and off, else Off.
      const levels = (chatSees && chatSees.think) || [];
      const want = (m.ollama || {}).think ?? false;
      const shown = levels.includes(want) ? want : want !== false && levels.includes(true) ? true : false;
      const levelName = (v) => v === false ? "Off" : v === true ? "On" : v === "xhigh" ? "X-high" : v[0].toUpperCase() + v.slice(1);
      const thinking = levels.length ? [
        el("h3", {}, "Thinking"),
        el("p", { class: "note", style: "margin:0 0 6px" }, "How hard Morgan thinks before replying. Higher is slower to start."),
        el("div", { class: "mg-chips" }, segOf(levels.map((v) => [v, levelName(v)]), shown, (v) => setConfig({ "ollama.think": v }))),
      ] : [];
      models.replaceChildren(
        el("h3", {}, "Chat model"), chips(r.chat || [], chat, "ollama.model", false), ...missing(r.chat || [], chat, false),
        ...thinking,
        el("h3", {}, "Vision model"), el("p", { class: blind ? "note err" : "note", style: "margin:0 0 6px" },
          blind ? `${chat} can't see. Choose a vision model below.`
            : "What Morgan sees with. Only models that can see are listed."),
        visionChips,
        el("h3", {}, "Embedding model"), el("p", { class: "note", style: "margin:0 0 6px" }, "For finding earlier conversations. Changing it re-reads the whole transcript."),
        chips(r.embedding || [], embed, "embedModel", true), ...missing(r.embedding || [], embed, true));
    };
    url.addEventListener("keydown", (e) => { if (e.key === "Enter") look(); });

    const oracle = m.oracleModel || "";
    const plans = [["haiku", "Haiku"], ["sonnet", "Sonnet"], ["opus", "Opus"]];
    if (oracle && !plans.some(([v]) => v === oracle)) plans.push([oracle, oracle]);

    const accountRow = el("div", {});
    const drawAccount = (a) => {
      const said = !a.ok ? (a.error || "Morgan did not say") : a.loggedIn ? `${a.email || "Signed in"}${a.plan ? ` · ${a.plan}` : ""}` : a.error || "Not signed in";
      // The sign-in is the brain's, kept where it runs: on another computer, it is made there.
      const elsewhere = mgPlace && mgPlace.role === "client" && !mgPlace.brainHere;
      const sign = elsewhere
        ? el("small", { class: "note" }, `On ${mgPlace.server}: heymorgan ${a.ok && a.loggedIn ? "logout" : "login"} there`)
        : a.ok && a.loggedIn
          ? el("button", { class: "t-btn", onclick: () => { shared.bridge.morganAccount("logout"); say("Sign out in the terminal, then Check again"); } }, "Sign out")
          : el("button", { class: "t-btn", onclick: () => { shared.bridge.morganAccount("login"); say("Sign in in the terminal and your browser, then Check again"); } }, "Sign in");
      accountRow.replaceChildren(mgRow("Claude account", said, sign,
        el("button", { class: "t-btn", onclick: async () => { say("Checking…"); const r = await ask("oracle.account"); if (mgLive()) { drawAccount(r); say(""); } } }, "Check again")));
    };
    drawAccount(account);

    const whose = mgPlace && mgPlace.role === "client" && !mgPlace.brainHere
      ? `These are the brain's, on ${mgPlace.server}, changed there from here.` : "These are the brain's, on this computer.";
    mgBody(
      el("p", { class: "note", style: "margin:0 0 6px" }, whose),
      el("h3", {}, "Ollama"),
      mgRow("Address", "The Ollama server that does the talking", url,
        el("button", { class: "t-btn", onclick: look }, "Look"),
        el("button", { class: "t-btn", onclick: () => { const u = url.value.trim(); if (u && u !== savedUrl) setConfig({ "ollama.url": u }); else say("Nothing changed"); } }, "Use it")),
      models,
      el("h3", {}, "Claude"),
      el("p", { class: "note", style: "margin:0 0 6px" }, "Claude, for what the local model cannot do. Its sign-in is its own, apart from any other Claude login here."),
      mgRow("Model", "", segOf(plans, oracle, (v) => setConfig({ "oracle.model": v }))),
      accountRow);
    look();
  }

  // ---------------------------------------------------------------- Morgan: voice

  // What draws the listening rows again when it is stopped or started elsewhere: the bar, the battery.
  let mgHeard = () => {};
  /** Whether Morgan listens on this computer, and when it stops by itself (heymorgan's 1.30; nothing from one before it). */
  function mgListening(now) {
    if (!now) return [];
    const host = el("div", {});
    const set = async (args) => { const r = await change("client.listen", args); if (r) draw(r.listening); };
    const LEVELS = [0, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80];
    const draw = (l) => {
      const levels = (LEVELS.includes(l.below) ? LEVELS : [...LEVELS, l.below].sort((a, b) => a - b)).map((n) => [n, n ? `${n}%` : "Never"]);
      host.replaceChildren(
        mgRow("Listen for the wake word", l.why === "battery" ? "Off: on battery" : l.why === "held" ? "Off during this meeting" : "", mgSwitch(l.on, (on) => set({ on }))),
        ...(l.battery ? [
          mgRow("Only when plugged in", "", mgSwitch(l.plugged, (plugged) => set({ plugged }))),
          ...(l.plugged ? [] : [mgRow("Stop listening at", "Battery left; starts again when plugged in", dropdown(levels, l.below, (below) => set({ below })))]),
        ] : []));
    };
    draw(now);
    mgHeard = async () => {
      const r = host.isConnected ? await ask("client.get") : {};
      if (r.listening) draw(r.listening);
    };
    return [el("h3", {}, "Listening on this computer"), host];
  }

  async function mgVoice() {
    const [v, heard, here] = await Promise.all([ask("voice.list"), ask("voices.status"), ask("client.get")]);
    if (!mgLive() || failed(v)) return;
    let chosen = v.kokoroVoice;
    const grid = el("div", { class: "mg-chips mg-scroll" });
    const drawGrid = () => grid.replaceChildren(...(v.kokoro || []).map((name) =>
      el("button", { class: "chip" + (name === v.kokoroVoice && v.engine === "kokoro" ? " on" : "") + (name === chosen ? " picked" : ""),
        onclick: () => { chosen = name; drawGrid(); chosenName.textContent = name; } }, name)));
    const chosenName = el("span", { class: "n", style: "width:auto" }, chosen || "");
    drawGrid();
    const parts = [...mgListening(here.listening), el("h3", {}, "Morgan's voice")];
    const made = heard.ok && heard.where === "here" ? "on this computer" : "by the brain";
    parts.push(el("p", { class: "note" }, `Morgan's speech is made ${made}, and heard here.`));
    if (!v.kokoroInstalled) parts.push(el("p", { class: "note err" }, `Kokoro is not installed where Morgan's speech is made (${made}).`));
    parts.push(grid, mgRow("Chosen", "Hear it before using it", chosenName,
      el("button", { class: "t-btn", onclick: async () => { if (chosen) await change("voice.preview", { engine: "kokoro", voice: chosen }, "Playing…"); } }, "Hear it"),
      el("button", { class: "t-btn", onclick: () => {
        if (!chosen) return;
        const values = {};
        if (chosen !== v.kokoroVoice) values.kokoroVoice = chosen;
        if (v.engine !== "kokoro") values.engine = "kokoro";
        if (Object.keys(values).length) setConfig(values); else say("Already its voice");
      } }, "Use it")));

    // Voices it knows, by whom; teaching one is done by speaking, when Morgan asks.
    parts.push(el("h3", {}, "Voices it knows"));
    const known = el("div", {});
    const drawKnown = (s) => {
      if (!s.ok) { known.replaceChildren(el("p", { class: "note err" }, s.error || "Morgan did not say")); return; }
      if (!s.installed) { known.replaceChildren(el("p", { class: "note" }, "Telling voices apart is not installed where Morgan's speech is made.")); return; }
      const who = el("input", { type: "text", spellcheck: "false", placeholder: "Whose voice?" });
      const teach = async () => {
        const name = who.value.trim();
        if (!name) { say("Whose voice is it? Type a name first", true); return; }
        if (await change("voices.enroll", { name, aloud: true })) {
          say("Speak when Morgan asks");
          known.append(el("p", { class: "note" }, `Speak when Morgan asks: ${name}, six short lines, about a minute.`),
            el("div", { class: "data-buttons" }, el("button", { class: "t-btn", onclick: async () => drawKnown(await ask("voices.status")) }, "Look again")));
        }
      };
      who.addEventListener("keydown", (e) => { if (e.key === "Enter") teach(); });
      // Taught here, a voice is this device's own; one shared by every device is forgotten for all of them.
      const prints = s.prints || (s.enrolled || []).map((name) => ({ name, own: s.where === "here" }));
      known.replaceChildren(
        ...prints.map((p) => mgRow(p.name, s.where === "here" ? "" : p.own ? "Taught on this device, for this device" : "Shared by every device",
          twiceBtn("Forget", p.own || s.where === "here" ? "Forget it?" : "Forget on every device?", async () => {
            const r = await change("voices.forget", { name: p.name, scope: p.own ? "device" : "everywhere" }, `${p.name} forgotten`);
            if (r) drawKnown(r);
          }))),
        ...((s.enrolled || []).length ? [] : [Kit.empty("None taught yet")]),
        mgRow("Teach a voice", "Its person speaks six short lines", who, el("button", { class: "t-btn", onclick: teach }, "Enroll")));
    };
    drawKnown(heard);
    parts.push(known);
    mgBody(...parts);
  }

  // ---------------------------------------------------------------- Morgan: camera

  // What draws the camera's rows again when it is turned on, held or let go elsewhere.
  let mgSeen = () => {};
  /** This computer's camera, watched (heymorgan's 1.32): on or off here alone; what may be said unasked; and the faces known, everywhere. */
  async function mgCamera() {
    const [here, known] = await Promise.all([ask("client.get"), ask("faces.list")]);
    if (!mgLive() || failed(here)) return;
    if (!here.watching) { mgBody(el("p", { class: "note" }, "Morgan here needs an update first.")); return; }
    const host = el("div", {}), faces = el("div", {});
    const WHY = { held: "Off during a meeting or while sharing", battery: "Off: on battery", busy: "Off: another app has the camera", lid: "Off: the lid is closed", dark: "The camera shows only black", none: "No camera here", failed: "Not working" };
    const set = async (args) => { const r = await change("client.watch", args); if (r) draw(r.watching); };
    const draw = (w) => host.replaceChildren(
      ...(w.ready ? [
        mgRow("Watch the camera", w.on ? (w.why === "failed" && w.failed) || WHY[w.why] || "" : w.camera ? "" : WHY.none, mgSwitch(w.on, (on) => set({ on }))),
        ...(w.battery ? [mgRow("Only when plugged in", "", mgSwitch(w.plugged, (plugged) => set({ plugged })))] : []),
        ...(w.watching ? [mgRow("Your face", "Look at the camera first", el("button", { class: "t-btn", onclick: async () => { const r = await change("client.watch.teach"); if (r) { say(r.said); draw(r.watching); const k = await ask("faces.list"); if (k.ok) drawFaces(k); } } }, "Learn it here"))] : []),
        el("h3", {}, "Speaks up, when you're there"),
        mgRow("Hello, and what she sees", "", mgSwitch(w.remarks, (remarks) => set({ remarks }))),
        mgRow("Musings", "And what's coming up", mgSwitch(w.musings, (musings) => set({ musings }))),
        mgRow("Chat and questions", "Now and then, when you're alone", mgSwitch(w.chat, (chat) => set({ chat }))),
      ] : [
        mgRow("Recognizing people", w.failed || "66 MB to download", el("button", { class: "t-btn", disabled: w.installing ? "" : null, onclick: async () => { const r = await change("client.watch.install"); if (r) draw(r.watching); } }, w.installing ? "Installing…" : "Install")),
      ]));
    draw(here.watching);
    mgSeen = async () => {
      const r = host.isConnected ? await ask("client.get") : {};
      if (r.watching) draw(r.watching);
    };
    const drawFaces = (r) => faces.replaceChildren(...(r.faces || []).map((f) => mgRow(f.name, [f.me ? "You" : "", f.person ? "" : "No card in Talaris"].filter(Boolean).join(" · "),
      // Which is the user's: she learns it by their voice, or is told. An older Morgan does not say, and is not asked.
      f.me === false ? el("button", { class: "t-btn", onclick: async () => { const now = await change("faces.mine", { id: f.id }, `${f.name} is you`); if (now) drawFaces(now); } }, "This is me") : null,
      twiceBtn("Forget", "Forget on every device?", async () => { const now = await change("faces.forget", { id: f.id }, `${f.name} forgotten`); if (now) drawFaces(now); }))),
    ...((r.faces || []).length ? [] : [Kit.empty(r.ok ? "None yet" : r.error || "Morgan did not say")]));
    drawFaces(known);
    mgBody(el("h3", {}, "This computer"), host, el("h3", {}, "Faces she knows"), faces);
  }

  // ---------------------------------------------------------------- Morgan: memory

  const mgOpen = new Set(); // topics shown open, kept across readings
  let mgFilter = "";
  let mgByDate = false; // every note newest first, whatever its topic, rather than topic by topic
  const mgTopicsOff = new Set(); // the topics left out, by name

  // Morgan puts the day a note was made at its end: "(2026-11-05)". A note typed in Settings has none.
  const NOTE_DATE = /\s*\((\d{4}-\d{2}-\d{2})\)\s*$/;
  // A topic's color: by its name, so that it keeps it when others come and go.
  const topicTint = (name) => `var(--tint-${[...String(name)].reduce((sum, ch) => (sum * 31 + ch.codePointAt(0)) % 8, 0) + 1})`;

  async function mgMemory() {
    const [mem, garden] = await Promise.all([ask("memory.list"), ask("memory.garden.report")]);
    if (!mgLive() || failed(mem)) return;
    const topics = mem.topics || [];
    // Notes are addressed by their place in the topic: one changed, the topic is
    // read again before another of its notes may be.
    const busy = new Set();
    const again = () => loadMorgan(true);
    const noteChange = async (topic, op, args, said) => {
      busy.add(topic);
      drawNotes();
      await change(op, { topic, ...args }, said);
      again();
    };

    const filter = Kit.searchBox(el("input", { type: "text", spellcheck: "false", placeholder: "Find topics and notes" }));
    filter.value = mgFilter;
    filter.addEventListener("input", () => { mgFilter = filter.value; drawNotes(); });
    const list = el("div", { class: "mg-scroll mg-topics" });
    const picker = el("div", { class: "mg-picker" });
    const views = el("span");

    // One note, to change where it stands. By date its day is said beside it, so it is not in the words
    // being changed, and goes back on the end of them.
    const noteRow = (t, { text, index }, dated = false) => {
      const locked = busy.has(t.name);
      const others = topics.filter((o) => o.name !== t.name);
      const day = dated ? text.match(NOTE_DATE)?.[1] : null;
      const words = day ? text.replace(NOTE_DATE, "") : text;
      const body = el("div", { class: "mg-note-text", ...(locked ? {} : { contenteditable: "plaintext-only" }), spellcheck: "false" }, words);
      const done = () => {
        const now = body.textContent.replace(/\s+/g, " ").trim();
        if (busy.has(t.name) || now === words) return;
        if (!now) { body.textContent = words; say("An empty note is deleted with ×", true); return; }
        noteChange(t.name, "memory.note.set", { index, text: day ? `${now} (${day})` : now }, "Note changed");
      };
      body.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); body.blur(); }
        if (e.key === "Escape") { e.stopImmediatePropagation(); body.textContent = words; body.blur(); }
      });
      body.addEventListener("blur", done);
      // Where it may go, in the kit's menu (kit.js): put away by a press elsewhere or Escape, as every menu is.
      const moveBtn = el("button", { class: "t-btn small", onclick: (e) => {
        if (Kit.openedBy() === e.currentTarget) { Kit.popAway(); return; }
        Kit.menu(e.currentTarget, others.map((o) => ({ label: o.name, act: () => noteChange(t.name, "memory.note.move", { index, to: o.name }, `Moved to ${o.name}`) })));
      } }, "Move to…");
      return el("div", { class: "mg-note" + (locked ? " locked" : "") },
        ...(dated ? [el("div", { class: "mg-note-of" }, el("span", { class: "dot", style: `background: ${topicTint(t.name)}` }), t.name)] : []),
        el("div", { class: "mg-note-row" }, body, ...(others.length && !locked ? [moveBtn] : []),
          ...(locked ? [] : [Kit.twice(xBtn("Delete it"), { ask: "Delete it?", act: () => noteChange(t.name, "memory.note.delete", { index }, "Note deleted") })])));
    };

    const topicBlock = (t, notesShown, open) => {
      const head = el("button", { class: "mg-topic-head" + (open ? " open" : ""), onclick: () => { if (mgOpen.has(t.name)) mgOpen.delete(t.name); else mgOpen.add(t.name); drawNotes(); } },
        Kit.caret(open), el("b", {}, t.name), el("small", {}, `${t.notes.length} · ${t.description || "no description"}`));
      const block = el("div", { class: "mg-topic" }, head);
      if (!open) return block;
      const locked = busy.has(t.name);
      const notes = notesShown.map((note) => noteRow(t, note));
      if (!t.notes.length) notes.push(Kit.empty("Nothing here yet"));
      else if (!notesShown.length) notes.push(Kit.empty("Nothing matches"));

      const add = el("input", { type: "text", spellcheck: "false", placeholder: "+ Note: type it and press Enter" });
      add.addEventListener("keydown", (e) => { if (e.key === "Enter" && add.value.trim() && !busy.has(t.name)) noteChange(t.name, "memory.note.add", { text: add.value.trim() }, "Note added"); });

      // Its name and description, changed together.
      const tools = el("div", { class: "data-buttons" });
      const drawTools = () => tools.replaceChildren(
        el("button", { class: "t-btn", onclick: renaming }, "Rename"),
        twiceBtn("Delete topic", "Delete it and its notes?", async () => { mgOpen.delete(t.name); await change("memory.topic.delete", { topic: t.name }, "Topic deleted"); again(); }));
      const renaming = () => {
        const name = mgInput(t.name, { placeholder: "Its name" });
        const description = mgInput(t.description, { placeholder: "What belongs here" });
        tools.replaceChildren(name, description,
          el("button", { class: "t-btn", onclick: drawTools }, "Cancel"),
          el("button", { class: "t-btn", onclick: async () => {
            const n = name.value.trim() || t.name;
            if (await change("memory.topic.rename", { topic: t.name, name: n, description: description.value.trim() }, "Topic changed")) {
              if (mgOpen.delete(t.name)) mgOpen.add(n);
              again();
            }
          } }, "Save"));
        name.focus();
      };
      drawTools();
      block.append(el("div", { class: "mg-topic-body" }, ...notes, ...(locked ? [] : [add]), tools));
      return block;
    };

    // As Library's Find: the topics in their colors, each with how many, pressed to leave it out.
    function drawPicker(counts) {
      picker.replaceChildren(el("div", { class: "gv-kinds" }, ...topics.map((t) =>
        el("button", { class: `chip${mgTopicsOff.has(t.name) ? "" : " on"}${counts.get(t.name) ? "" : " none"}`, title: `${mgTopicsOff.has(t.name) ? "Show" : "Hide"} ${t.name}`,
          onclick: () => { if (mgTopicsOff.has(t.name)) mgTopicsOff.delete(t.name); else mgTopicsOff.add(t.name); drawNotes(); } },
          el("span", { class: "dot", style: `background: ${topicTint(t.name)}` }), t.name, el("span", { class: "n" }, String(counts.get(t.name) || 0)))),
        el("button", { class: "t-btn small kall", title: mgTopicsOff.size ? "Show every topic" : "Hide every topic", onclick: () => {
          if (mgTopicsOff.size) mgTopicsOff.clear(); else for (const t of topics) mgTopicsOff.add(t.name);
          drawNotes();
        } }, mgTopicsOff.size ? "All" : "None")));
    }

    function drawNotes() {
      views.replaceChildren(segOf([["topic", "By topic"], ["date", "By date"]], mgByDate ? "date" : "topic", (v) => { mgByDate = v === "date"; drawNotes(); }));
      const q = mgFilter.trim().toLowerCase();
      const has = (s) => Kit.matches(q, s);
      const found = (t) => t.notes.map((text, index) => ({ text, index })).filter((n) => !q || has(n.text) || has(t.name) || has(t.description));
      drawPicker(new Map(topics.map((t) => [t.name, found(t).length])));
      if (mgByDate) return drawByDate(found);
      drawTopics(q, has);
    }

    // Newest first, under the day; those with no day, after them all.
    function drawByDate(found) {
      const rows = topics.filter((t) => !mgTopicsOff.has(t.name)).flatMap((t) => found(t).map((note) => ({ t, note, day: note.text.match(NOTE_DATE)?.[1] ?? "" })));
      rows.sort((a, b) => b.day.localeCompare(a.day));
      const out = [];
      let day = null;
      for (const row of rows) {
        if (row.day !== day) {
          day = row.day;
          out.push(el("div", { class: "mg-day" }, day ? Kit.day(`${day}T12:00:00`, { year: true }) : "No date"));
        }
        out.push(noteRow(row.t, row.note, true));
      }
      list.replaceChildren(...(out.length ? out : [Kit.empty(mgFilter.trim() ? "Nothing matches" : "Nothing to show")]));
    }

    function drawTopics(q, has) {
      const blocks = [];
      for (const t of topics) {
        if (mgTopicsOff.has(t.name)) continue;
        const all = t.notes.map((text, index) => ({ text, index }));
        if (!q) { blocks.push(topicBlock(t, all, mgOpen.has(t.name))); continue; }
        const byName = has(t.name) || has(t.description);
        const matching = all.filter((n) => has(n.text));
        if (!byName && !matching.length) continue;
        // A topic found by its notes opens on them; found by its name, on all of them.
        blocks.push(topicBlock(t, byName ? all : matching, mgOpen.has(t.name) || (!byName && matching.length > 0)));
      }
      list.replaceChildren(...(blocks.length ? blocks : [Kit.empty(q ? "Nothing matches" : topics.length ? "Nothing to show" : "No topics yet")]));
    }
    drawNotes();

    const newName = el("input", { type: "text", spellcheck: "false", placeholder: "Its name" });
    const newWhat = el("input", { type: "text", spellcheck: "false", placeholder: "What belongs here" });
    const addTopic = async () => {
      const name = newName.value.trim();
      if (!name) { say("A topic needs a name", true); return; }
      if (await change("memory.topic.add", { name, description: newWhat.value.trim() }, "Topic added")) { mgOpen.add(name); again(); }
    };
    newWhat.addEventListener("keydown", (e) => { if (e.key === "Enter") addTopic(); });

    // Documents kept in full, and pictures, each opened in a sheet in the page.
    const docs = (mem.documents || []).map((d) => mgRow(d.title, [d.source, mgWhen(d.t), `${Number(d.size).toLocaleString()} characters`].filter(Boolean).join(" · "),
      el("button", { class: "t-btn", onclick: () => mgReadDoc(d.title) }, "Read"),
      twiceBtn("Delete", "Delete it?", async () => { if (await change("memory.document.delete", { title: d.title }, "Deleted from memory; the original is untouched")) again(); })));
    const pics = (mem.pictures || []).map((p) => el("button", { class: "mg-pic", title: p.note || p.label, onclick: () => mgViewPicture(p) },
      el("b", {}, p.label), el("small", {}, p.note || mgWhen(p.t))));

    mgBody(
      el("div", { class: "row" }, el("span", { class: "name" }, "Topics", el("small", {}, `${topics.length}`)), el("span", { class: "what" }, views, filter)),
      picker,
      list,
      mgRow("+ Topic", "", newName, newWhat, el("button", { class: "t-btn", onclick: addTopic }, "Add")),
      el("h3", {}, "Documents kept in full"),
      el("div", { class: "mg-scroll" }, ...(docs.length ? docs : [Kit.empty("None")])),
      el("h3", {}, "Pictures"),
      pics.length ? el("div", { class: "mg-pics mg-scroll" }, ...pics) : el("p", { class: "note" }, "None. Say “remember what I look like” or “this is my dog” while the camera can see."),
      mgGarden(garden, again));
  }

  // The gardener: what it changed, day by day, each change undone on its own.
  function mgGarden(g, again) {
    const now = el("button", { class: "t-btn small" }, "Tidy now");
    now.addEventListener("click", async () => {
      now.disabled = true;
      now.textContent = "Tidying…";
      say("Tidying… this can take minutes");
      const r = await change("memory.garden.run", {});
      if (r) say(r.changes ? `Tidied: ${r.changes} change${r.changes === 1 ? "" : "s"}` : "Tidied: nothing to change");
      if (mgLive()) again();
    });
    const days = (g && g.ok ? g.days : null) || [];
    const report = days.flatMap((day) => [
      el("div", { class: "label mg-day" }, day.when || day.day),
      ...(day.changes || []).map((c) => el("div", { class: "row mg-change" + (c.undone ? " undone" : "") },
        el("span", { class: "mg-said" }, c.said || c.kind, ...(c.detail ? [el("small", {}, c.detail)] : [])),
        el("span", { class: "what mg-end" }, c.undone ? el("span", { class: "note", style: "margin:0" }, "Undone")
          : el("button", { class: "t-btn", onclick: async () => { if (await change("memory.garden.undo", { id: c.id }, "Undone")) again(); } }, "Undo")))),
    ]);
    return el("div", {},
      el("h3", { class: "with-btn" }, "Kept tidy", now),
      ...(g && !g.ok ? [el("p", { class: "note err" }, g.error || "")] : []),
      report.length ? el("div", { class: "mg-scroll" }, ...report)
        : el("p", { class: "note" }, "Nothing tidied yet. Once a day, when nothing is going on, Morgan merges notes that say the same thing, folds small topics it made into the others, and splits topics grown too big. Topics you made are never folded away."));
  }

  // A sheet over the page: a document's text or a picture. Escape puts it away, not Settings.
  function mgSheet(title, ...kids) {
    mgCloseSheet();
    const sheet = el("div", { class: "kit-scrim", id: "mg-sheet", onclick: (e) => { if (e.target === sheet) mgCloseSheet(); } },
      el("div", { class: "kit-sheet mg-sheet-box" },
        el("div", { class: "mg-sheet-head" }, el("span", { class: "label" }, title), el("button", { class: "t-btn small", onclick: mgCloseSheet }, "Close")),
        ...kids));
    document.body.append(sheet);
    return sheet;
  }
  function mgCloseSheet() { const s = $("mg-sheet"); if (s) s.remove(); }
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("mg-sheet")) { e.stopImmediatePropagation(); mgCloseSheet(); }
  }, { capture: true });

  async function mgReadDoc(title) {
    const text = el("div", { class: "mg-sheet-text" }, "Reading…");
    mgSheet(title, text);
    const r = await ask("memory.document.get", { title });
    if (!r.ok) { text.textContent = r.error || "Morgan did not answer"; text.classList.add("err"); return; }
    text.textContent = r.text || "";
    const meta = [r.source, mgWhen(r.t)].filter(Boolean).join(" · ");
    if (meta) text.before(el("p", { class: "note", style: "margin:0 0 8px" }, meta));
    if (r.more) text.after(el("p", { class: "note" }, `…and ${Number(r.more).toLocaleString()} more characters, not shown here.`));
  }

  async function mgViewPicture(p) {
    const box = el("div", { class: "mg-sheet-pic" }, el("p", { class: "note" }, "Opening…"));
    mgSheet(p.label, box, ...(p.note ? [el("p", { class: "note" }, p.note)] : []),
      el("div", { class: "data-buttons" }, twiceBtn("Delete", "Delete it?", async () => {
        if (await change("memory.picture.delete", { label: p.label }, "Picture deleted")) { mgCloseSheet(); if (mgLive()) loadMorgan(true); }
      })));
    const r = await ask("memory.picture.view", { label: p.label });
    if (!r.ok || !r.data) { box.replaceChildren(el("p", { class: "note err" }, r.error || "Morgan did not send the picture")); return; }
    // Morgan keeps JPEGs mostly; a PNG says so in its first bytes.
    const type = r.data.startsWith("iVBOR") ? "image/png" : "image/jpeg";
    box.replaceChildren(el("img", { alt: p.label, src: `data:${type};base64,${r.data}` }));
  }

  // ---------------------------------------------------------------- Morgan: reminders

  async function mgReminders() {
    const r = await ask("reminders.list");
    if (!mgLive() || failed(r)) return;
    const draw = (list) => mgBody(...(list.length ? list.map((x) => mgRow(x.text || "A timer", x.when || mgWhen(x.at),
      twiceBtn("Cancel", "Cancel it?", async () => { const now = await change("reminders.cancel", { id: x.id }, "Cancelled"); if (now && mgLive()) draw(now.reminders || []); })))
      : [el("p", { class: "note" }, "None. Say “remind me to…” or “set a timer for…”, and Morgan speaks up when it is due.")]));
    draw(r.reminders || []);
  }

  // ---------------------------------------------------------------- Morgan: connections

  const mgToolsOpen = new Set();
  const MODES = [["allow", "Allow"], ["ask", "Ask"], ["off", "Off"]];
  const MODE_SAID = { allow: "runs when Morgan calls it", ask: "waits for your yes", off: "not given to Morgan" };

  /*
   * Morgan's MCP servers, in two lists: those Morgan's brain keeps, on this
   * computer or another — and **this machine's own**
   * (`client.json`), which run here and reach only what is here: Talaris's,
   * which reads this machine's encrypted store, first among them. Both are
   * changed from here; each tool is Allow (run when Morgan calls it), Ask (put
   * to you for a yes first) or Off (protocol 1.5).
   */
  async function mgConnections() {
    const [r, own] = await Promise.all([ask("mcp.list"), ask("client.mcp.list")]);
    if (!mgLive() || failed(r)) return;
    let servers = r.servers || [];
    let mine = own.ok ? own.servers || [] : [];
    const client = own.ok && own.role === "client";
    const draw = () => {
      const redrawServers = (x) => { if (x && mgLive()) { servers = x.servers || []; draw(); } };
      const redrawMine = (x) => { if (x && mgLive()) { mine = x.servers || []; draw(); } };
      // This machine's own, as the server lists them too, are shown once: in their own list.
      const ownNames = new Set(mine.map((m) => m.name));
      const theirs = servers.filter((s) => !(s.allow === "device" && ownNames.has(s.name)));

      const serverBlock = (s, onThisMachine) => {
        const elsewhere = s.allow === "device";
        const op = (o) => (onThisMachine ? `client.${o}` : o);
        const redraw = onThisMachine ? redrawMine : redrawServers;
        const key = `${onThisMachine ? "own" : "brain"}:${s.name}`;
        const state = s.connected ? "Connected" : `Can't reach it${s.error ? `: ${s.error}` : ""}`;
        const meta = [s.target, s.hasKey ? "key saved" : "", elsewhere ? "" : state].filter(Boolean).join(" · ");
        const open = mgToolsOpen.has(key);
        const head = el("div", { class: "row net" + (s.connected || elsewhere ? "" : " mg-bad") }, el("span", { class: "name" }, s.name, el("small", {}, meta)),
          el("span", { class: "what" },
            el("button", { class: "t-btn", onclick: () => { if (open) mgToolsOpen.delete(key); else mgToolsOpen.add(key); draw(); } }, open ? "Hide tools" : `Tools (${(s.tools || []).length})`),
            ...(elsewhere ? [] : [twiceBtn("Remove", "Remove it?", async () => redraw(await change(op("mcp.remove"), { name: s.name }, "Server removed")))])));
        const block = el("div", { class: "mg-server" }, head);
        if (!open) return block;
        const body = el("div", { class: "mg-tools" });
        // Another device's own: changed on that device.
        if (elsewhere) body.append(el("p", { class: "note", style: "margin:0 0 4px" }, `Kept on ${s.device}; changed there.`));
        else {
          body.append(mgRow("Tools that change things", "Until one is set by itself: Ask, or Off", segOf([["all", "Ask"], ["read", "Off"]], s.allow,
            async (allow) => redraw(await change(op("mcp.allow"), { name: s.name, allow }, "Saved")))));
        }
        for (const t of s.tools || []) {
          const mode = t.mode || (t.on ? (t.readOnly ? "allow" : "ask") : "off");
          body.append(mgRow(t.name, `${t.readOnly ? "Reads" : "Changes things"} · ${MODE_SAID[mode]}`, ...(elsewhere ? [] : [segOf(MODES, mode,
            async (m) => redraw(await change(op("mcp.tool"), { name: s.name, tool: t.name, mode: m }, `${t.name}: ${m}`)))])));
        }
        if (!(s.tools || []).length) body.append(el("p", { class: "note", style: "margin:4px 0" }, "No tools read."));
        block.append(body);
        return block;
      };

      const reconnect = el("button", { class: "t-btn small" }, "Reconnect all");
      reconnect.addEventListener("click", async () => { reconnect.disabled = true; say("Connecting…"); redrawServers(await change("mcp.reconnect", {}, "Connected again")); reconnect.disabled = false; });

      const name = el("input", { type: "text", spellcheck: "false", placeholder: "Short name" });
      const target = el("input", { type: "text", spellcheck: "false", placeholder: "https://… or a command to run" });
      const key = el("input", { type: "password", placeholder: "Access key, if it needs one" });
      // A client adds a server to the brain on the server, or to its own list, here.
      let where = "brain";
      const mgRowWhere = () => {
        const row = mgRow("Runs", "On the server, or on this machine (it reaches what is here)",
          segOf([["brain", "On the server"], ["here", "Here"]], where, (w) => { where = w; row.replaceWith(mgRowWhere()); }));
        return row;
      };
      const add = async () => {
        const t = target.value.trim();
        if (!name.value.trim() || !t) { say("A server needs a name, and a URL or a command", true); return; }
        const args = /^https?:\/\//.test(t) ? { name: name.value.trim(), url: t, ...(key.value.trim() ? { key: key.value.trim() } : {}) } : { name: name.value.trim(), command: t };
        say("Connecting…");
        if (where === "here") redrawMine(await change("client.mcp.add", args, "Server added"));
        else redrawServers(await change("mcp.add", args, "Server added"));
      };
      mgBody(
        el("h3", { class: "with-btn" }, client ? "On the server" : "MCP servers", reconnect),
        el("div", { class: "mg-scroll" }, ...(theirs.length ? theirs.map((s) => serverBlock(s, false)) : [Kit.empty("None yet")])),
        ...(mine.length ? [
          el("h3", {}, client ? "On this machine" : "This machine's own"),
          el("p", { class: "note" }, client ? "Run here and offered to the server; what they reach never leaves this machine but as answers."
            : "Kept for this machine (client.json): they stay if Morgan's brain moves to a server."),
          el("div", { class: "mg-scroll" }, ...mine.map((s) => serverBlock(s, true))),
        ] : []),
        el("h3", {}, "Add a server"),
        mgRow("Name", "Letters and digits", name),
        mgRow("Where", "A URL, or a command to run", target),
        mgRow("Access key", "For a URL that needs one", key),
        ...(client ? [mgRowWhere()] : []),
        el("div", { class: "row" }, el("span", { class: "name" }), el("span", { class: "what" }, el("button", { class: "t-btn", onclick: add }, "Add"))),
        el("p", { class: "note" }, "Servers that need a browser sign-in cannot be added here; those are reached through Claude."));
    };
    draw();
  }

  // ---------------------------------------------------------------- Morgan: log

  async function mgLog() {
    const r = await ask("log.recent", { count: 200 });
    if (!mgLive() || failed(r)) return;
    const lines = r.lines || [];
    const box = el("div", { class: "mg-log" }, ...(lines.length ? lines.map((l) =>
      el("div", { class: `mg-line ${l.level || "info"}` }, el("span", { class: "mg-at" }, l.at || ""), el("span", {}, l.text || "")))
      : [Kit.empty("Nothing logged since it started")]));
    mgBody(el("h3", { class: "with-btn" }, "The latest 200 lines", el("button", { class: "t-btn small", onclick: () => loadMorgan(true) }, "Refresh")), box);
    box.scrollTop = box.scrollHeight;
  }

  const MG_PAGES = { where: mgWhere, assistant: mgAssistant, models: mgModels, voice: mgVoice, camera: mgCamera, memory: mgMemory,
    reminders: mgReminders, connections: mgConnections, log: mgLog };

  return { ask, mgSwitch, choiceOf, stepper, mgRow, loadMorgan, onMorganReply, onHearing: () => mgHeard(), onSeeing: () => mgSeen() };
})();
