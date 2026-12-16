// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The popup's page. Everything it can do goes through the bridge; nothing here
// runs a command itself.

"use strict";

const $ = (id) => document.getElementById(id);
let bridge = null;
let dragging = false;

function disarm() {
  for (const b of document.querySelectorAll(".menu-item.armed")) {
    Kit.unask(b);
  }
}

// The menus that are sized by their content say how tall it is: the panel
// let go of the surface's bottom for a moment and measured, with the room
// round it (4 above, 30 below and 22 beside for its shadow).
function fit() {
  // Each panel's id is the popup's name.
  const panel = document.getElementById(document.body.dataset.popup);
  if (!panel || !bridge) return;
  const was = panel.style.bottom;
  panel.style.bottom = "auto";
  // A few pixels to spare: a fraction lost to rounding cuts a row off.
  const height = Math.ceil(panel.getBoundingClientRect().height + 34 + 4);
  panel.style.bottom = was;
  bridge.fit(height);
  // The folded tray's pane is as wide as its icons, a row of up to eight, and
  // no narrower than its heading (with the 18 either side for its shadow).
  if (panel.id === "trayicons" && bridge.fitWidth) {
    // Measured, not assumed: the buttons, the gaps, and everything round them
    // (an assumed padding left the fourth icon wrapping out of the pane).
    const icons = $("tray-icons"), first = icons.firstElementChild;
    const n = Math.max(1, icons.children.length), row = Math.min(n, TRAY_ROW);
    const px = (el, ...keys) => keys.reduce((sum, k) => sum + (parseFloat(getComputedStyle(el)[k]) || 0), 0);
    const button = first ? first.getBoundingClientRect().width : 34;
    const gap = parseFloat(getComputedStyle(icons).columnGap) || 4;
    const around = px(icons, "paddingLeft", "paddingRight") + px(panel, "paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth");
    bridge.fitWidth(Math.ceil(Math.max(120, row * button + (row - 1) * gap + around) + 44 + 2));
  }
}
const TRAY_ROW = 8;
// Measured once the typeface is in — the fallback is shorter, and a menu sized
// to it was cut off — and again whenever what is in a panel changes size.
const refit = () => document.fonts.ready.then(() => requestAnimationFrame(fit));
if (window.ResizeObserver) {
  const watch = new ResizeObserver(() => refit());
  for (const id of ["power", "volume", "brightness"]) { const el = document.getElementById(id); if (el) for (const child of el.children) watch.observe(child); }
}

// The current project at a glance (Super+Shift+G): everything in it, as a list or a graph.
document.getElementById("glance-here").addEventListener("click", () => bridge && bridge.glance());
// On one desktop, the Talaris menu's panels (bar.py, openPanel), as their bar buttons are elsewhere.
document.querySelectorAll("#talaris-panels [data-panel]").forEach((b) => {
  if (Icons[b.dataset.icon]) b.insertAdjacentHTML("afterbegin", Icons[b.dataset.icon]());
  b.addEventListener("click", () => bridge && bridge.openPanel(b.dataset.panel));
});
/** The Talaris menu's open applications (bar.py, openApps): each window, the one in front first; chosen, brought forward. */
function drawOpenApps() {
  bridge.openApps((text) => {
    let apps = [];
    try { apps = JSON.parse(text || "[]"); } catch { apps = []; }
    const box = $("open-apps");
    box.replaceChildren(...(apps.length ? apps.map((a) => {
      const b = document.createElement("button");
      b.className = "menu-item" + (a.front ? " front" : "");
      b.title = a.hidden ? `${a.title || a.app} (hidden)` : (a.title || a.app);
      if (a.icon) {
        const img = Object.assign(document.createElement("img"), { className: "app-ic", src: `talaris-ui://icon/?n=${encodeURIComponent(a.icon)}`, alt: "" });
        b.append(img);
      }
      const t = Object.assign(document.createElement("span"), { className: "app-t" });
      t.append(Object.assign(document.createElement("span"), { className: "nm", textContent: a.app }));
      if (a.title && a.title !== a.app) t.append(Object.assign(document.createElement("small"), { textContent: a.title }));
      b.append(t);
      b.addEventListener("click", () => bridge.focusApp(a.address));
      return b;
    }) : [Object.assign(document.createElement("div"), { className: "none", textContent: "None open" })]));
    refit();
  });
}
// The archive's browser: archived projects, out of every list but this one.
document.getElementById("archive-open").addEventListener("click", () => bridge && bridge.archive());

// The projects, from the bar's project name: the current one marked, another gone to.
let projectsShown = null;
function drawProjects() {
  // Many projects scroll inside the menu rather than run off the screen: most of its height, at most.
  $("project-list").style.maxHeight = `${Math.round(screen.availHeight * 0.7)}px`;
  bridge.projects((text) => {
    const list = JSON.parse(text);
    $("project-list").replaceChildren(...(list.length ? list.flatMap((p, i) => {
      // A group's name over its projects, as Tasks groups them, a line above it (an empty one: the line alone, over the projects Tasks does not show).
      if ("group" in p) {
        const sep = Object.assign(document.createElement("div"), { className: "menu-sep" });
        if (!p.group) return [sep];
        const name = Object.assign(document.createElement("div"), { className: "hint", textContent: p.group });
        return i ? [sep, name] : [name];
      }
      const b = Object.assign(document.createElement("button"), { className: "menu-item" + (p.current ? " on" : "") + (p.inGroup ? " in-group" : "") });
      // Its desktop as last seen (thumbs.py), or its wallpaper: a project known by its look too.
      const thumb = Object.assign(document.createElement("img"), { className: "thumb", alt: "", src: `talaris-ui://thumb/?project=${encodeURIComponent(p.id)}&t=${Date.now()}` });
      b.append(thumb, Object.assign(document.createElement("span"), { className: "pname", textContent: p.name }), Object.assign(document.createElement("span"), { className: "code", textContent: p.code }));
      // Always asked of the process, the current one too: it knows which is current now, and
      // going to the current project brings its desktop back if the screen is elsewhere.
      b.addEventListener("click", () => bridge.goProject(p.id));
      return [b];
    }) : [note("No projects")]));
    refit();
  });
}

// The bell's list, newest first. Opening it reads them all — the bell's count
// goes — but clears none; those new this time stay marked as new while it is out.
let noticesShown = null;
let newThisTime = new Set();
function drawNotices() {
  bridge.notifications((text) => {
    const list = JSON.parse(text);
    newThisTime = new Set(list.filter((n) => !n.read).map((n) => n.id));
    showNotices(list);
    if (newThisTime.size) bridge.readNotices();
  });
}
/** When it came, as the kit says when anything happened. */
const noticeWhen = (at) => Kit.ago(at);
/** A body's markup (the spec allows a little: <b>, <i>, <a>) as plain text; parsed inert, never run. */
function plainText(markup) {
  if (!markup) return "";
  return (new DOMParser().parseFromString(String(markup), "text/html").body.textContent || "").trim();
}
function showNotices(list) {
  $("notice-clear").hidden = !list.length;
  $("notice-read").hidden = !list.some((n) => !n.read);
  $("notice-list").replaceChildren(...(list.length ? list.map((n) => {
    const d = Object.assign(document.createElement("div"), { className: "notice" + (n.read && !newThisTime.has(n.id) ? "" : " unread") });
    if (!n.read) d.addEventListener("click", (e) => { if (!e.target.closest("button")) bridge.readNotice(n.id); });
    const top = Object.assign(document.createElement("div"), { className: "top" });
    if (n.icon) top.append(Object.assign(document.createElement("img"), { src: n.icon, alt: "" }));
    else top.insertAdjacentHTML("beforeend", Icons.bell());
    const x = button("", () => bridge.dismissNotice(n.id), "x-btn");
    x.title = "Dismiss";
    x.innerHTML = Icons.close();
    top.append(Object.assign(document.createElement("span"), { className: "app", textContent: n.app || "" }),
      Object.assign(document.createElement("span"), { className: "when", textContent: n.at ? noticeWhen(n.at) : "" }), x);
    d.append(top);
    if (n.summary) d.append(Object.assign(document.createElement("div"), { className: "sum", textContent: n.summary }));
    const body = plainText(n.body);
    if (body) d.append(Object.assign(document.createElement("div"), { className: "body", textContent: body }));
    const acts = Object.assign(document.createElement("div"), { className: "acts" });
    const read = () => { if (!n.read) bridge.readNotice(n.id); };
    for (const [key, label] of n.actions || []) if (key !== "default") acts.append(button(label || key, () => { read(); bridge.actNotice(n.id, key); }));
    if (n.canOpen) acts.append(button("Open", () => { read(); bridge.openNotice(n.id); }));
    d.append(acts);
    return d;
  }) : [note("No notifications")]));
}
$("notice-clear").addEventListener("click", () => bridge && bridge.clearNotices());
$("notice-read").addEventListener("click", () => bridge && bridge.readNotices());
// Snoozed: none shown on the screen, all still listed here (snooze.py).
function drawSnooze(by) {
  $("notice-title").textContent = by ? "Snoozed" : "Notifications";
  const b = $("notice-snooze");
  b.classList.toggle("on", !!by);
  b.innerHTML = by ? Icons.bellOff() : Icons.bell();
  b.title = !by ? "Snooze: none shown on the screen" : by === "display" ? "Snoozed while a second display is in: show them" : by === "sharing" ? "Snoozed while the screen is shared: show them" : "Show them again";
  b.setAttribute("aria-pressed", String(!!by));
}
$("notice-snooze").addEventListener("click", () => bridge && bridge.snoozeNotices());

// Morgan's timers and reminders still to come, above the notifications: what
// each is, how long is left (counted down each second while the list is out),
// and a Cancel asked twice. Asked for when the list opens and again whenever
// Morgan says one was set, changed or went off (bar.py).
let timers = [];
let timerTick = null;
function drawTimers(answer) {
  timers = answer && answer.ok ? (answer.reminders || []) : [];
  $("timers").hidden = !timers.length;
  showTimers();
  clearInterval(timerTick);
  timerTick = timers.length ? setInterval(() => {
    if (document.body.dataset.popup !== "notifications") { clearInterval(timerTick); return; }
    showTimers();
  }, 1000) : null;
}
/** Within the hour, the time left ("4:32"); further off, when — as the kit says anything to come, Morgan's panel too. */
const timeLeft = (at) => Kit.future(at);
/** How much of a timer is left, 1 to 0, within the hour; none further off. */
function share(t) {
  const now = Date.now(), made = t.made || now;
  return t.at - now < 3600000 && t.at > made ? Math.min(1, Math.max(0, (t.at - now) / (t.at - made))) : 0;
}
function showTimers() {
  $("timer-list").replaceChildren(...timers.map((t) => {
    const d = Object.assign(document.createElement("div"), { className: "timer" });
    d.insertAdjacentHTML("beforeend", t.text ? Icons.clock() : Icons.timer());
    const what = Object.assign(document.createElement("div"), { className: "what", textContent: t.text || "Timer" });
    what.append(Object.assign(document.createElement("small"), {
      textContent: Kit.clock(t.at) }));
    d.append(what, Object.assign(document.createElement("span"), { className: "left", textContent: timeLeft(t.at) }),
      twice("Cancel", `timer-${t.id}`, () => bridge.cancelReminder(t.id)));
    const bar = Object.assign(document.createElement("span"), { className: "bar track" });
    bar.append(document.createElement("i"));
    bar.style.setProperty("--left", share(t));
    bar.hidden = t.at - Date.now() >= 3600000;
    d.append(bar);
    return d;
  }));
}

// ---------------------------------------------------------------- how the machine is doing
//
// Read each second while the power menu is open (bar.py, system → sysmon.py), and the last minute drawn.
const SYS_N = 60;
const sysSeen = { cpu: [], mem: [] };
let sysTimer = 0, sysAt = 0;
const gb = (b) => `${(b / 2 ** 30).toFixed(1)} GB`;
const mb = (b) => (b >= 2 ** 30 ? gb(b) : `${Math.round(b / 2 ** 20)} MB`);
function spark(id, values) {
  const svg = $(id);
  const pts = values.map((v, i) => `${(i + SYS_N - values.length).toFixed(1)},${(20 - (v / 100) * 19.5).toFixed(2)}`);
  svg.querySelector("polyline").setAttribute("points", pts.join(" "));
  svg.querySelector("polygon").setAttribute("points", pts.length ? `${SYS_N - values.length},20 ${pts.join(" ")} ${SYS_N - 1},20` : "");
}
function drawSys(r) {
  if (!r || r.error) { $("sys-cpu-v").textContent = r && r.error ? "Can't read" : ""; return; }
  const memPct = r.mem.total ? (100 * r.mem.used) / r.mem.total : 0;
  // Closed a while: its minute starts again, rather than joining the old one across the gap.
  if (Date.now() - sysAt > 3000) { sysSeen.cpu = []; sysSeen.mem = []; }
  sysAt = Date.now();
  for (const [k, v] of [["cpu", r.cpu], ["mem", memPct]]) { sysSeen[k].push(v); if (sysSeen[k].length > SYS_N) sysSeen[k].shift(); }
  $("sys-cpu-v").textContent = `${Math.round(r.cpu)}% busy`;
  // What is in use, of all there is; how much is free, in its tip.
  $("sys-mem-v").textContent = `${gb(r.mem.used)} used of ${gb(r.mem.total)}`;
  $("sys-mem-v").title = `${gb(r.mem.total - r.mem.used)} free`;
  $("sys-swap-v").textContent = r.swap.total ? `${mb(r.swap.used)} used of ${gb(r.swap.total)}` : "None";
  // The load beside the cores it is shared among: above that, things wait.
  $("sys-load-v").textContent = `${r.load[0].toFixed(2)} · ${r.cores} cores`;
  $("sys-load-v").title = `Over 1, 5 and 15 minutes: ${r.load.join(", ")}`;
  // Temperature, and each reading that is a concern (yellow) or trouble (red), marked, with why beneath.
  const h = r.health || { issues: [] };
  $("sys-temp-v").textContent = h.temperature != null ? `${Math.round(h.temperature)}°C` : "Can't read";
  const rowOf = { memory: "sys-mem-v", pressure: "sys-mem-v", swap: "sys-swap-v", load: "sys-load-v", temperature: "sys-temp-v" };
  for (const id of new Set(Object.values(rowOf))) $(id).classList.remove("lvl-1", "lvl-2");
  // Two on one row (memory low, and thrashing): the worse shows, lvl-2 being written after lvl-1.
  for (const i of h.issues) $(rowOf[i.what]).classList.add(`lvl-${i.level}`);
  $("sys-issues").replaceChildren(...h.issues.map((i) => Object.assign(document.createElement("div"), { className: `lvl-${i.level}`, textContent: i.text })));
  spark("sys-cpu", sysSeen.cpu);
  spark("sys-mem", sysSeen.mem);
  const cell = (cls, text) => { const d = document.createElement("span"); d.className = cls; d.textContent = text; return d; };
  $("sys-top").replaceChildren(cell("n head", "Busiest"), cell("c head", "CPU"), cell("m head", "Memory"),
    ...r.top.flatMap((p) => [cell("n", p.name), cell("c", `${p.cpu < 10 ? p.cpu.toFixed(1) : Math.round(p.cpu)}%`), cell("m", mb(p.mem))]));
}
function sysTick() {
  if (!bridge || !bridge.system) return;
  bridge.system((text) => { try { drawSys(JSON.parse(text)); } catch { /* the next one */ } });
}
function watchSys(on) {
  if (on && !sysTimer) { sysTick(); sysTimer = setInterval(sysTick, 1000); }
  if (!on && sysTimer) { clearInterval(sysTimer); sysTimer = 0; }
}

let clipsShown = null;
function onState(s) {
  const opening = s.popup && s.popup !== document.body.dataset.popup;
  watchSys(s.popup === "power");
  if (s.popup === "display" && s.displays) drawDisplays(s.displays);
  if (s.popup === "listen" && s.listening) drawListen(s.listening);
  if (s.popup === "power") {
    $("task-manager").hidden = !s.taskManager;
    $("task-manager").title = s.taskManager ? `Open ${s.taskManager.name}` : "";
  }
  // Drawn afresh each time it is shown: opened again on its own kind, it is not "opening" by kind,
  // and a list kept from before marks the project that was current then.
  // On one desktop this is the Talaris menu: the panels alone, no projects (DESIGN, One desktop), and as tall as they are.
  if (s.popup === "projects") { $("talaris-panels").hidden = !s.oneDesktop; $("project-part").hidden = !!s.oneDesktop; }
  if (s.popup === "projects" && s.oneDesktop && bridge && bridge.openApps) drawOpenApps();
  if (s.popup === "projects" && !s.oneDesktop && bridge && s.shown !== projectsShown) { projectsShown = s.shown; drawProjects(); }
  if (s.popup === "clipboard" && bridge && s.shown !== clipsShown) { clipsShown = s.shown; document.body.dataset.popup = s.popup; Clips.open(); }
  if (s.popup === "notifications") drawSnooze(s.snoozed);
  if (s.popup === "notifications" && bridge && s.shown !== noticesShown) { noticesShown = s.shown; drawNotices(); bridge.remindersRead(); }
  document.body.dataset.popup = s.popup || "";
  if (s.popup) refit();
  // Two frames on, said: a page that is not being drawn never gets there, and the process mends it (bar.py, _check_drawn).
  if (s.popup && bridge && bridge.shownDrawn) { const shown = s.shown; requestAnimationFrame(() => requestAnimationFrame(() => bridge.shownDrawn(shown))); }
  disarm();
  if (opening && s.popup === "weather") { forecast = null; wxMode = "hours"; drawWeather(); }
  if (opening && s.popup === "fitness") drawHealth();
  if (opening && s.popup === "trends") Trends.open();
  if (opening && (s.popup === "network" || s.popup === "bluetooth")) {
    open = { key: "", busy: "", armed: "", scanning: false };
    typedPw = { key: "", value: "" };
    $(s.popup === "network" ? "nets" : "devs").replaceChildren(note("Reading…"));
    $("net-err").textContent = $("bt-err").textContent = "";
  }
}

function onMachine(m) {
  const b = m.brightness || {};
  if (b.present) {
    if (!dragging) $("br-level").value = b.level;
    $("br-level").style.setProperty("--fill", `${$("br-level").value}%`);
    $("br-n").textContent = `${b.level}%`;
  }
  const v = m.volume || {};
  if (!v.present) return;
  // Not while the slider is in the hand: a reading from before the drag would
  // pull it back.
  if (!dragging) $("level").value = v.level;
  $("level").style.setProperty("--fill", `${$("level").value}%`);
  $("vol-n").textContent = `${v.level}%`;
  $("vol-state").textContent = v.muted ? "MUTED" : "";
  $("mute").textContent = v.muted ? "Unmute" : "Mute";
}

/*
 * Lock and suspend lose nothing, so they act at once. Logging out, restarting
 * and shutting down end everything open, so the first press only arms the row
 * and says what the second will do.
 */
for (const b of document.querySelectorAll("#power .menu-item")) {
  // Each with its icon (icons.js), ahead of its words.
  if (b.dataset.icon && Icons[b.dataset.icon]) b.insertAdjacentHTML("afterbegin", Icons[b.dataset.icon]());
  b.addEventListener("click", () => {
    if (!bridge) return;
    // Asked as everything is asked (kit.js): the row says what a second press will do.
    if (b.dataset.ask && !Kit.ask(b, { ask: b.dataset.ask })) return;
    disarm();
    bridge.power(b.dataset.verb);
  });
}

// Listening's menu (listen.py): stop, discard, or say this is an earlier meeting continued after a break.
for (const b of document.querySelectorAll("#listen .menu-item[data-listen]")) {
  b.addEventListener("click", () => {
    if (!bridge) return;
    if (b.dataset.ask && !Kit.ask(b, { ask: b.dataset.ask })) return;
    disarm();
    bridge.listenDo(b.dataset.listen);
  });
}
function drawListen(l) {
  const at = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const row = (id, name, said) => {
    const b = document.createElement("button");
    b.className = "menu-item";
    const tick = Object.assign(document.createElement("span"), { className: "tick", textContent: (l.continues || "") === id ? "✓" : "" });
    const nm = Object.assign(document.createElement("span"), { className: "nm", textContent: name });
    b.append(tick, nm);
    if (said) b.append(Object.assign(document.createElement("small"), { textContent: said }));
    b.addEventListener("click", () => bridge && bridge.listenDo(`continue:${id}`));
    return b;
  };
  $("listen-pause").textContent = l.paused ? "Go on listening" : "Pause";
  // Notes taken: kept or not as you say, when what was heard is let go.
  $("listen-keep").hidden = !l.notes;
  $("listen-discard").textContent = l.notes ? "Discard, my notes too" : "Discard and stop";
  $("listen-discard").dataset.ask = l.notes ? "Discard it all, your notes too?" : "Discard what was heard and stop?";
  const recent = l.recent || [];
  $("listen-recent").replaceChildren(row("", "No, a meeting of its own", ""),
    ...recent.map((m) => row(m.id, m.title || "Meeting", `${at(m.from)}–${at(m.to)}${m.kind === "approved" ? " · approved" : " · unreviewed"}`)));
}

$("level").addEventListener("pointerdown", () => { dragging = true; });
addEventListener("pointerup", () => { dragging = false; });
$("level").addEventListener("input", () => {
  $("level").style.setProperty("--fill", `${$("level").value}%`);
  if (bridge) bridge.volume(String($("level").value));
});
$("mute").addEventListener("click", () => bridge && bridge.volume("mute"));
// The screen's brightness, by touch as the bar's button is by scrolling.
$("br-level").addEventListener("pointerdown", () => { dragging = true; });
$("br-level").addEventListener("input", () => {
  $("br-level").style.setProperty("--fill", `${$("br-level").value}%`);
  $("br-n").textContent = `${$("br-level").value}%`;
  if (bridge) bridge.brightness(String($("br-level").value));
});

// The ways back that live in the page: Escape, the pointer going elsewhere,
// and telling the process about input so its idle counts from the last of it.
addEventListener("keydown", (e) => { if (e.key === "Escape" && bridge) bridge.file(); });
addEventListener("blur", () => { if (bridge) bridge.file(); });
for (const type of ["pointerdown", "pointermove", "wheel", "keydown"]) {
  addEventListener(type, () => bridge && bridge.activity(), { passive: true, capture: true });
}

// ---------------------------------------------------------------- Wi-Fi and Bluetooth
//
// Each panel draws the state the process last read. A press asks the process
// to act; the row says it is working until the process answers with the state
// after, and the tool's own complaint if it failed.

let open = { key: "", busy: "", armed: "", scanning: false };
let wifi = null;
let blue = null;

/** An empty list, said as the kit says it; with a class, a line of words in that look (a heading). */
function note(text, cls) { return cls ? Object.assign(document.createElement("div"), { className: cls, textContent: text }) : Kit.empty(text); }
function button(text, onclick, cls = "t-btn small") {
  const b = Object.assign(document.createElement("button"), { className: cls, textContent: text });
  b.addEventListener("click", (e) => { e.stopPropagation(); onclick(b); });
  return b;
}
function row(icon, name, meta, { current = false, busy = false, onclick } = {}) {
  const r = document.createElement("div");
  r.className = "menu-item" + (current ? " on" : "") + (busy ? " busy" : "");
  r.innerHTML = icon;
  r.append(Object.assign(document.createElement("span"), { className: "nm", textContent: name }));
  if (meta) r.append(Object.assign(document.createElement("span"), { className: "meta", innerHTML: meta }));
  if (onclick && !busy) r.addEventListener("click", onclick);
  return r;
}
/** Asked twice, like the power menu: the first press only says what the second will do. */
function twice(text, key, act) {
  // Asked as everything is asked (kit.js), kept by key across the list being drawn again.
  return Kit.twice(button(text, () => {}), { key, ask: `${text} it?`, act });
}
function toggleOpen(key, redraw) { open.key = open.key === key ? "" : key; open.armed = ""; redraw(); }

function sendNet(request, busyKey) {
  open.busy = busyKey;
  $("net-err").textContent = "";
  bridge.network(JSON.stringify(request));
  drawWifi();
}
function sendBt(request, busyKey) {
  open.busy = busyKey;
  $("bt-err").textContent = "";
  bridge.bluetooth(JSON.stringify(request));
  drawBlue();
}

let typedPw = { key: "", value: "" };
function drawWifi() {
  if (!wifi) return;
  $("wifi-on").classList.toggle("on", wifi.on);
  const list = $("nets");
  if (!wifi.on) { list.replaceChildren(note("Wi-Fi is off")); return; }
  const rows = [];
  for (const n of wifi.networks) {
    const key = `net:${n.ssid}`;
    const busy = open.busy === key;
    const meta = busy ? "WORKING" : n.connected ? "CONNECTED" : n.known ? "SAVED" : n.secure ? Icons.lock() : "OPEN";
    rows.push(row(Icons.wifi(n.signal), n.ssid, meta, {
      current: n.connected, busy,
      onclick: () => {
        // A network you can simply join is joined; anything else opens its row.
        if (!n.connected && (n.known || !n.secure)) sendNet({ verb: "join", ssid: n.ssid, known: n.known }, key);
        else toggleOpen(key, drawWifi);
      },
    }));
    if (open.key !== key || busy) continue;
    const d = Object.assign(document.createElement("div"), { className: "detail" });
    if (n.connected) {
      d.append(button("Disconnect", () => sendNet({ verb: "leave", ssid: wifi.active || n.ssid }, key)));
    } else if (n.enterprise) {
      d.append(note("Needs a sign-in this panel cannot ask for"),
        button("Sign in…", () => bridge.openSettings("wifi")));
    } else {
      // What is typed survives the list being drawn again (a scan coming in).
      const pw = Object.assign(document.createElement("input"), { type: "password", placeholder: "Password", value: typedPw.key === key ? typedPw.value : "" });
      pw.addEventListener("input", () => { typedPw = { key, value: pw.value }; });
      const join = () => { if (pw.value) sendNet({ verb: "join", ssid: n.ssid, password: pw.value }, key); };
      pw.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.stopPropagation(); join(); } });
      d.append(pw, button("Join", join));
      setTimeout(() => { pw.focus(); pw.setSelectionRange(pw.value.length, pw.value.length); }, 0);
    }
    if (n.known) d.append(twice("Forget", `forget:${key}`, () => sendNet({ verb: "forget", ssid: n.ssid }, key)));
    rows.push(d);
  }
  list.replaceChildren(...(rows.length ? rows : [note("No networks in reach")]));
}

function drawBlue() {
  if (!blue) return;
  $("bt-on").classList.toggle("on", !!blue.on);
  $("bt-on").disabled = !blue.present;
  $("scan").disabled = !blue.on || open.scanning;
  $("scan").textContent = open.scanning ? "Looking…" : "Find devices";
  const list = $("devs");
  if (!blue.present) { list.replaceChildren(note("No Bluetooth here")); return; }
  if (!blue.on) { list.replaceChildren(note("Bluetooth is off")); return; }
  const rows = [note("My devices", "hint")];
  if (!blue.paired.length) rows.push(note("None yet — Find devices to pair one"));
  for (const d of blue.paired) {
    const key = `bt:${d.mac}`;
    const busy = open.busy === key;
    const meta = busy ? "WORKING" : (d.connected ? "CONNECTED" : "") + (d.battery != null ? ` ${d.battery}%` : "");
    rows.push(row(Icons.bluetooth(d.connected), d.name, meta.trim(), {
      current: d.connected, busy, onclick: () => toggleOpen(key, drawBlue),
    }));
    if (open.key !== key || busy) continue;
    const det = Object.assign(document.createElement("div"), { className: "detail" });
    det.append(d.connected
      ? button("Disconnect", () => sendBt({ verb: "disconnect", mac: d.mac }, key))
      : button("Connect", () => sendBt({ verb: "connect", mac: d.mac }, key)),
    twice("Forget", `forget:${key}`, () => sendBt({ verb: "forget", mac: d.mac }, key)));
    rows.push(det);
  }
  if (blue.nearby.length) {
    rows.push(note("Nearby", "hint"));
    for (const d of blue.nearby) {
      const key = `bt:${d.mac}`;
      rows.push(row(Icons.bluetooth(false), d.name, open.busy === key ? "PAIRING" : "PAIR", {
        busy: open.busy === key, onclick: () => sendBt({ verb: "pair", mac: d.mac, name: d.name }, key),
      }));
    }
  }
  list.replaceChildren(...rows);
}

function onPanel(p) {
  if (p.kind === "fitness") {
    $("hl-now").disabled = false;
    $("hl-now").textContent = "Refresh";
    if (document.body.dataset.popup === "fitness") drawHealthOf(p.state || {});
    return;
  }
  if (p.kind === "network") {
    wifi = p.state;
    // A row closed after what was done in it (joined, forgotten), not by a scan coming in while a password is typed.
    const did = open.busy;
    open.busy = "";
    $("net-err").textContent = p.error || "";
    if (!p.error && did) open.key = "";
    drawWifi();
  } else if (p.kind === "battery") {
    drawBattery(p.state, p.error);
  } else if (p.kind === "weather") {
    forecast = p.state;
    drawWeather(p.error);
  } else if (p.kind === "bluetooth") {
    blue = p.state;
    open.busy = "";
    open.scanning = false;
    $("bt-err").textContent = p.error || "";
    if (!p.error) open.key = "";
    drawBlue();
  }
}

// ---------------------------------------------------------------- the weather
// Now, large; then the hours ahead Settings says, or (the switch) the next 10 days — fetched each time it opens (location.py).
let forecast = null;
let wxMode = "hours";
/**
 * Health (the core's fitness.ts, through the bar's `fitness`): today's steps big; last night's sleep, its stages as a
 * bar; the resting heart rate, the latest, HRV and SpO2, each as Google worked it out; the tracker's battery and last
 * sync. Only what Google has is shown; not signed in, said, with the way to Settings.
 */
const STAGES = [["deep", "Deep", "var(--accent)"], ["rem", "REM", "color-mix(in srgb, var(--accent) 60%, var(--surface))"],
  ["light", "Light", "color-mix(in srgb, var(--accent) 30%, var(--surface))"], ["awake", "Awake", "color-mix(in srgb, var(--muted) 45%, transparent)"]];
const hhmm = (min) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;
const hlAt = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
$("hl-settings").onclick = () => bridge && bridge.openSettings("health");
// Refresh: Google read now (bar.py, read_fitness), the panel drawn again when it answers (onPanel).
$("hl-now").onclick = () => {
  if (!bridge || !bridge.fitnessNow) return;
  $("hl-now").disabled = true;
  $("hl-now").textContent = "Reading…";
  bridge.fitnessNow();
};
// The bar's `fitness` answers through the channel, as every slot does here: asked, then drawn when it comes.
function drawHealth() {
  if (bridge && bridge.fitness) bridge.fitness((text) => { let f = {}; try { f = JSON.parse(text); } catch { /* nothing to show */ } drawHealthOf(f); });
}
function drawHealthOf(f) {
  const rows = $("hl-rows");
  $("hl-dev").textContent = f.device ? [f.device.name, f.device.battery != null ? `${f.device.battery}%` : "", f.device.lastSync ? `synced ${hlAt(f.device.lastSync)}` : ""].filter(Boolean).join(" · ") : "";
  if (!f.connected || f.reading) {
    $("hl-now").replaceChildren();
    // No answer at all (the core restarting) is not "signed out"; a first reading on its way is asked again shortly.
    rows.replaceChildren(note(!("connected" in f) ? "Talaris isn't answering just now. Trying again…" : f.reading ? "Reading…" : f.error || "Not signed in to Google Health. Settings › Health signs you in."));
    refit();
    if (!("connected" in f) || f.reading) setTimeout(() => { if (document.body.dataset.popup === "fitness") drawHealth(); }, 3000);
    return;
  }
  const now = $("hl-now");
  now.innerHTML = `${Icons.steps()}<span class="t">${f.steps != null ? f.steps.toLocaleString() : "—"}</span><span class="s"><b>steps today</b>${f.at ? `<span>as of ${hlAt(new Date(f.at).toISOString())}</span>` : ""}</span>`;
  const row = (what, value, more = "") => {
    const r = document.createElement("div");
    r.className = "hl-row";
    r.innerHTML = `<span class="what"></span><span class="v"></span>`;
    r.firstChild.textContent = what;
    r.lastChild.textContent = value;
    if (more) { const m = document.createElement("small"); m.textContent = more; r.lastChild.append(m); }
    return r;
  };
  const out = [];
  if (f.sleep) {
    const s = f.sleep, r = row("Sleep", hhmm(s.asleep), `${hlAt(s.start)}–${hlAt(s.end)}`);
    const total = STAGES.reduce((n, [k]) => n + (s.stages[k] || 0), 0);
    if (total) {
      const bar = document.createElement("div");
      bar.className = "hl-stages";
      const key = document.createElement("div");
      key.className = "hl-key";
      for (const [k, label, color] of STAGES) {
        if (!s.stages[k]) continue;
        const seg = document.createElement("span");
        seg.style.cssText = `width:${(100 * s.stages[k]) / total}%;background:${color}`;
        bar.append(seg);
        const item = document.createElement("span");
        item.innerHTML = `<i style="background:${color}"></i>`;
        item.append(`${label} ${hhmm(s.stages[k])}`);
        key.append(item);
      }
      r.append(bar, key);
    }
    out.push(r);
  }
  if (f.restingHeartRate != null) out.push(row("Resting heart rate", `${Math.round(f.restingHeartRate)}`, "bpm"));
  if (f.heartRate) out.push(row("Heart rate", `${Math.round(f.heartRate.bpm)}`, `bpm at ${hlAt(f.heartRate.at)}`));
  if (f.hrv != null) out.push(row("Heart rate variability", `${Math.round(f.hrv)}`, "ms"));
  if (f.spo2 != null) out.push(row("Blood oxygen", `${f.spo2}`, "%"));
  rows.replaceChildren(...(out.length ? out : [note("Nothing yet today")]));
  refit();
}

/**
 * Trends (the Health popup's): each measure a small chart of its own scale, one under the other, sharing the days —
 * never two scales on one axis. A week, a month, three months or a year; the measures shown chosen as chips and kept.
 * A day with nothing is a break in the line (a day alone between breaks, a dot). Hovering reads every chart at that day.
 */
const Trends = (() => {
  const METRICS = [
    { key: "sleep", name: "Sleep", of: (d) => (d.asleep != null ? d.asleep / 60 : null), fmt: (v) => `${v.toFixed(1)} h` },
    { key: "steps", name: "Steps", of: (d) => d.steps ?? null, fmt: (v) => Math.round(v).toLocaleString() },
    { key: "rhr", name: "Resting HR", of: (d) => d.restingHeartRate ?? null, fmt: (v) => `${Math.round(v)} bpm` },
    { key: "hrv", name: "HRV", of: (d) => d.hrv ?? null, fmt: (v) => `${Math.round(v)} ms` },
    { key: "spo2", name: "Blood O₂", of: (d) => d.spo2 ?? null, fmt: (v) => `${v}%` },
    { key: "outcome", name: "The day", of: (d) => (d.gut && d.gut.outcome != null ? d.gut.outcome : null), fmt: (v) => ["Loss", "Draw", "Win"][v + 1], fixed: [-1, 1], ends: ["Loss", "Win"] },
    { key: "energy", name: "Energy", of: (d) => (d.gut && d.gut.energy != null ? d.gut.energy : null), fmt: (v) => `${v}/4`, fixed: [1, 4], ends: ["Low", "High"] },
    { key: "mood", name: "Mood", of: (d) => (d.gut && d.gut.mood != null ? d.gut.mood : null), fmt: (v) => `${v}/4`, fixed: [1, 4], ends: ["Bad", "Good"] },
  ];
  const RANGES = [["7", "Week"], ["30", "Month"], ["91", "3 months"], ["365", "Year"]];
  const kept = (k, d) => { try { return JSON.parse(localStorage.getItem(`trends:${k}`)) ?? d; } catch { return d; } };
  let range = kept("range", "30"), shown = kept("shown", ["sleep", "steps", "mood", "energy", "outcome"]), days = [], data = {};
  const pad = (n) => String(n).padStart(2, "0");
  const dayOf = (t) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  const NS = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs = {}, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };

  $("tr-back").innerHTML = Icons.prev();
  $("tr-back").onclick = () => bridge && bridge.healthBack();
  $("hl-trends").onclick = () => bridge && bridge.trendsOpen && bridge.trendsOpen();

  function controls() {
    const seg = $("tr-range");
    seg.replaceChildren(...RANGES.map(([v, label]) => { const b = document.createElement("button"); b.textContent = label; b.className = v === range ? "on" : "";
      b.onclick = () => { range = v; localStorage.setItem("trends:range", JSON.stringify(v)); open(); }; return b; }));
    $("tr-metrics").replaceChildren(...METRICS.map((m) => { const b = document.createElement("button"); b.textContent = m.name; b.className = shown.includes(m.key) ? "on" : "";
      b.setAttribute("aria-pressed", String(shown.includes(m.key)));
      b.onclick = () => { shown = shown.includes(m.key) ? shown.filter((k) => k !== m.key) : METRICS.map((x) => x.key).filter((k) => k === m.key || shown.includes(k));
        localStorage.setItem("trends:shown", JSON.stringify(shown)); controls(); plot(); }; return b; }));
  }

  function open() {
    controls();
    const n = Number(range), end = new Date();
    days = Array.from({ length: n }, (_, i) => dayOf(new Date(end.getFullYear(), end.getMonth(), end.getDate() - (n - 1 - i))));
    $("tr-read").textContent = "";
    if (!bridge || !bridge.healthDays) return;
    bridge.healthDays(days[0], days[days.length - 1], (text) => { try { data = JSON.parse(text) || {}; } catch { data = {}; } plot(); });
  }

  function plot() {
    const host = $("tr-plot");
    const rows = METRICS.filter((m) => shown.includes(m.key));
    if (!rows.length) { host.replaceChildren(note("Choose a measure above")); return; }
    const W = Math.max(300, host.clientWidth - 12), H = Math.max(120, host.clientHeight - 6);
    const L = 96, R = 10, rowH = H / rows.length, inner = (y0) => [y0 + 18, y0 + rowH - 8];
    const x = (i) => L + (days.length === 1 ? 0 : (i * (W - L - R)) / (days.length - 1));
    const svg = mk("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Trends over the last ${days.length} days` });
    const series = rows.map((m, r) => {
      const vals = days.map((d) => (data[d] ? m.of(data[d]) : null));
      const have = vals.filter((v) => v != null);
      let [lo, hi] = m.fixed || [Math.min(...have), Math.max(...have)];
      if (!m.fixed && have.length) { const padY = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1; lo -= padY; hi += padY; }
      const [top, bottom] = inner(r * rowH);
      const y = (v) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
      svg.append(mk("text", { x: 4, y: r * rowH + 13, class: "name" }, m.name));
      svg.append(mk("line", { x1: L, x2: W - R, y1: bottom, y2: bottom, class: "grid" }));
      if (!have.length) { svg.append(mk("text", { x: L, y: (top + bottom) / 2 + 4, class: "tick" }, "Nothing in these days")); return { m, vals, y }; }
      // Its scale, said at its two ends: the measure's own range, or the gauge's ends.
      const [a, b] = m.ends || [m.fmt(m.fixed ? m.fixed[0] : Math.min(...have)), m.fmt(m.fixed ? m.fixed[1] : Math.max(...have))];
      svg.append(mk("text", { x: L - 6, y: m.fixed ? y(m.fixed[1]) + 4 : y(Math.max(...have)) + 4, class: "tick", "text-anchor": "end" }, b));
      svg.append(mk("text", { x: L - 6, y: m.fixed ? y(m.fixed[0]) + 4 : y(Math.min(...have)) + 4, class: "tick", "text-anchor": "end" }, a));
      // The line, broken where a day has nothing; a day alone, a dot.
      let d = "", run = 0;
      vals.forEach((v, i) => {
        if (v == null) { run = 0; return; }
        d += `${run ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        const alone = (i === 0 || vals[i - 1] == null) && (i === vals.length - 1 || vals[i + 1] == null);
        if (alone) svg.append(mk("circle", { cx: x(i), cy: y(v), r: 2.5, class: "dot" }));
        run++;
      });
      if (d) svg.append(mk("path", { d, class: "line" }));
      return { m, vals, y };
    });
    // The days along the bottom: first, middle and last.
    for (const i of [0, Math.floor((days.length - 1) / 2), days.length - 1]) {
      const t = new Date(`${days[i]}T12:00`);
      svg.append(mk("text", { x: x(i), y: H - 1, class: "tick", "text-anchor": i === 0 ? "start" : i === days.length - 1 ? "end" : "middle" },
        t.toLocaleDateString([], { month: "short", day: "numeric" })));
    }
    // Hover: a line down every chart at the day nearest, its values read out above.
    const cross = mk("line", { y1: 0, y2: H - 12, class: "cross", visibility: "hidden" });
    const marks = series.map(() => mk("circle", { r: 4, class: "here", visibility: "hidden" }));
    const hit = mk("rect", { x: L, y: 0, width: W - L - R, height: H, fill: "transparent" });
    svg.append(cross, ...marks, hit);
    const read = (e) => {
      const box = svg.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * W;
      const i = Math.max(0, Math.min(days.length - 1, Math.round(((px - L) / (W - L - R)) * (days.length - 1))));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      series.forEach((s, k) => { const v = s.vals[i]; marks[k].setAttribute("visibility", v == null ? "hidden" : "visible"); if (v != null) { marks[k].setAttribute("cx", x(i)); marks[k].setAttribute("cy", s.y(v)); } });
      const t = new Date(`${days[i]}T12:00`), out = $("tr-read");
      out.replaceChildren(Object.assign(document.createElement("b"), { textContent: t.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) }),
        ...series.map((s) => { const v = s.vals[i]; const sp = document.createElement("span"); sp.className = v == null ? "muted" : ""; sp.textContent = ` · ${s.m.name} ${v == null ? "—" : s.m.fmt(v)}`; return sp; }));
    };
    hit.addEventListener("pointermove", read);
    hit.addEventListener("pointerdown", read);
    hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); marks.forEach((m) => m.setAttribute("visibility", "hidden")); });
    host.replaceChildren(svg);
  }
  addEventListener("resize", () => { if (document.body.dataset.popup === "trends") plot(); });
  return { open };
})();

function drawWeather(error) {
  const f = forecast;
  const seg = $("wx-mode");
  seg.replaceChildren(...[["hours", "Hours"], ["days", "10 days"]].map(([v, label]) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.className = v === wxMode ? "on" : "";
    b.onclick = () => { wxMode = v; drawWeather(); };
    return b;
  }));
  if (!f) { $("wx-now").replaceChildren(); $("wx-rows").replaceChildren(note(error || "Reading…")); refit(); return; }
  const now = f.now;
  // Where it is for: the place chosen, or the fix's town — "near", and roughly, when the fix is only a guess.
  // The town alone, beside the switch (cut short if it must be); the whole place, and how sure, in its tip.
  const town = f.place ? f.place.split(",")[0] : "";
  $("wx-place").textContent = town ? (f.rough ? `Near ${town}` : town) : "Weather";
  $("wx-place").title = f.place ? `${f.place}${f.rough ? " (roughly: from your internet address)" : ""}` : "";
  $("wx-now").innerHTML = `${Icons.sky(now.icon, now.day)}<span class="t">${now.temp}${f.unit}</span>`
    + `<span class="s"><b>${now.sky}</b><span>Feels like ${now.feels}°</span></span>`;
  const row = (when, icon, sky, temp, rain) => {
    const r = document.createElement("div");
    r.className = "wx-row";
    r.innerHTML = `<span class="when">${when}</span>${icon}<span class="sky">${sky}</span><span class="temp">${temp}${rain >= 20 ? `<span class="rain">${rain}%</span>` : ""}</span>`;
    return r;
  };
  const rows = wxMode === "hours"
    ? f.hours.map((h, i) => row(i === 0 ? "Now" : Kit.minutes(Number(h.at.slice(11, 13)) * 60), Icons.sky(h.icon, h.day), h.sky, `${h.temp}°`, h.rain))
    : f.days.map((d, i) => {
      const day = new Date(`${d.at}T12:00`);
      const name = i === 0 ? "Today" : i === 1 ? "Tomorrow" : Kit.day(day);
      return row(name, Icons.sky(d.icon, true), d.sky, `${d.hi}°<span class="lo">${d.lo}°</span>`, d.rain);
    });
  $("wx-rows").replaceChildren(...rows);
  refit();
}

// ---------------------------------------------------------------- the battery
// What is worth knowing at a glance: the level, plugged in or not and what it
// is doing, how long, what it draws, how worn it is, how it is set to charge.
function drawBattery(b, error) {
  if (!b || !b.present) { $("bat-rows").replaceChildren(note("No battery")); refit(); return; }
  const ch = b.charging || {};
  const charging = b.state === "charging";
  const held = b.plugged && !charging;
  $("bat-state").textContent = charging ? "CHARGING" : b.plugged ? "PLUGGED IN" : "ON BATTERY";
  $("bat-level").textContent = `${b.level}%`;
  $("bat-when").textContent = charging && b.untilFull ? `full in ${b.untilFull}`
    : held ? (ch.mode === "Custom" && ch.stop && b.level >= ch.stop - 1 ? `held at the ${ch.stop}% limit` : "not charging")
    : !b.plugged && b.untilEmpty ? `${b.untilEmpty} left` : "";
  const rows = [];
  const add = (k, v) => { if (v != null && v !== "") { const d = document.createElement("div"); d.className = "kv"; d.append(Object.assign(document.createElement("span"), { textContent: k }), Object.assign(document.createElement("span"), { textContent: v })); rows.push(d); } };
  if (!b.plugged || charging) add(charging ? "Charging at" : "Drawing", b.rate ? `${b.rate} W` : "");
  add("Charging", ch.mode ? (ch.mode === "Custom" && ch.start != null ? `Custom, ${ch.start}–${ch.stop}%` : ch.mode) : "");
  add("Health", b.health != null ? `${Math.min(100, b.health)}% of new` : "");
  add("Cycles", b.cycles != null ? String(b.cycles) : "");
  // A pen's battery (or a mouse's): as it last said — a pen says only while near, and some only once used a moment.
  for (const d of b.devices || []) add(d.name, d.level != null ? `${d.level}%${d.status === "charging" ? ", charging" : ""}` : "not said yet");
  if (error) add("", error);
  $("bat-rows").replaceChildren(...rows);
  // Balanced, performance, power saver — where the machine has a power mode to set.
  $("bat-profiles").replaceChildren(...(b.profiles || []).map((p) => {
    const btn = button(p.name.replace("power-saver", "Saver").replace(/^./, (c) => c.toUpperCase()), () => bridge.powerProfile(p.name), "");
    if (p.on) btn.classList.add("on");
    return btn;
  }));
  refit();
}
$("bat-settings").addEventListener("click", () => bridge.openSettings("power"));

// ---------------------------------------------------------------- displays
// Each display plugged in, and whether it is beside this screen or a copy of it (displays.py).
function drawDisplays(d) {
  const row = (x) => {
    const r = document.createElement("div");
    r.className = "disp";
    r.append(Object.assign(document.createElement("span"), { textContent: x.label }),
      Object.assign(document.createElement("span"), { className: "k", textContent: `${x.size}${x.hz ? ` · ${x.hz} Hz` : ""}` }));
    return r;
  };
  $("disp-list").replaceChildren(...(d.external.length ? d.external.map(row) : [note("None plugged in")]));
  $("disp-mode").replaceChildren(...[["extend", "Extend"], ["mirror", "Mirror"]].map(([k, label]) => {
    const b = Object.assign(document.createElement("button"), { className: d.mode === k ? "on" : "", textContent: label,
      title: k === "mirror" ? "The display shows a copy of this screen" : "The display is a screen of its own, beside this one" });
    b.addEventListener("click", () => { if (d.mode !== k && bridge) bridge.displayMode(k); });
    return b;
  }));
  refit();
}
$("disp-settings").addEventListener("click", () => bridge.openSettings("look"));

$("wifi-on").addEventListener("click", () => {
  if (!wifi) return;
  // Turned on, it looks for networks at once (machine.py): said so meanwhile.
  if (!wifi.on) $("nets").replaceChildren(note("Turning on and looking…"));
  sendNet({ verb: "power", on: !wifi.on }, "");
});
$("bt-on").addEventListener("click", () => blue && sendBt({ verb: "power", on: !blue.on }, ""));
// ---------------------------------------------------------------- the tray
function trayEntries(items, into) {
  for (const e of items) {
    if (e.type === "separator") { into.append(Object.assign(document.createElement("div"), { className: "menu-sep" })); continue; }
    if (e.children && e.children.length) {
      into.append(Object.assign(document.createElement("div"), { className: "hint sub", textContent: e.label }));
      const sub = Object.assign(document.createElement("div"), { className: "sub" });
      trayEntries(e.children, sub);
      into.append(sub);
      continue;
    }
    const b = Object.assign(document.createElement("button"), { className: "menu-item" });
    const mark = Object.assign(document.createElement("span"), { className: "tick" });
    if (e.toggle === "checkmark" && e.state === 1) mark.textContent = "✓";
    if (e.toggle === "radio" && e.state === 1) mark.textContent = "●";
    b.append(mark, Object.assign(document.createElement("span"), { textContent: e.label }));
    b.disabled = e.enabled === false;
    b.addEventListener("click", () => bridge.trayClick(e.id));
    into.append(b);
  }
}
// The folded tray's pane: a press here does what it does on the bar; the
// process places a menu where the pane is.
function drawTrayIcons(items) {
  $("tray-icons").replaceChildren(...items.filter((i) => !i.hidden).map((i) => {
    const b = Object.assign(document.createElement("button"), { title: i.tooltip ? `${i.title}: ${i.tooltip}` : i.title });
    if (i.status === "NeedsAttention") b.className = "attention";
    b.append(Object.assign(document.createElement("img"), { src: i.icon, alt: "" }));
    b.addEventListener("click", () => bridge.trayDo(i.id, "activate", -1));
    b.addEventListener("auxclick", (e) => { if (e.button === 1) bridge.trayDo(i.id, "secondary", -1); });
    b.addEventListener("contextmenu", (e) => { e.preventDefault(); bridge.trayDo(i.id, "menu", -1); });
    return b;
  }));
  if (document.body.dataset.popup === "trayicons") refit();
}

function drawTrayMenu(menu) {
  $("tray-title").textContent = (menu.title || "").toUpperCase();
  const list = $("tray-menu");
  list.replaceChildren();
  if (menu.error || !menu.items.length) list.append(note(menu.error ? "No menu" : "Nothing in its menu"));
  else trayEntries(menu.items, list);
  refit();
}

$("rescan").addEventListener("click", () => { $("nets").replaceChildren(note("Looking…")); bridge.panelRead("network", true); });
$("scan").addEventListener("click", () => { open.scanning = true; drawBlue(); bridge.panelRead("bluetooth", true); });
$("net-more").addEventListener("click", () => bridge.openSettings("wifi"));
$("bt-more").addEventListener("click", () => bridge.openTool("bluetooth"));

Surface.connect({ onState, onMachine }).then((b) => {
  bridge = b;
  b.panel.connect((text) => onPanel(JSON.parse(text)));
  b.trayMenu.connect((text) => drawTrayMenu(JSON.parse(text)));
  b.tray.connect((text) => drawTrayIcons(JSON.parse(text)));
  b.notices.connect((text) => { if (document.body.dataset.popup === "notifications") showNotices(JSON.parse(text)); });
  b.clips.connect(() => { if (document.body.dataset.popup === "clipboard") Clips.read(); });
  b.reminders.connect((text) => { try { drawTimers(JSON.parse(text)); } catch { drawTimers(null); } });
});
