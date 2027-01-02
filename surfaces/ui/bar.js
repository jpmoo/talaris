// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The bar's page: readings from the process, a clock of its own, and buttons
// that ask the process to act.

"use strict";

const $ = (id) => document.getElementById(id);
let bridge = null;
// Ctrl-click anywhere on the bar: tucked away for now, back when the pointer touches its edge (surfaces.py, tuck).
// Before anything under it hears the press.
document.addEventListener("click", (e) => {
  // (Not on an open application, whose Ctrl-click is Settings' to say, as on the dock.)
  if (!e.ctrlKey || !bridge || !bridge.tuck || e.target.closest("#apps .app")) return;
  e.preventDefault();
  e.stopPropagation();
  bridge.tuck();
}, true);
let barLeaving = null; // the slide back into hiding, held until the bar is taken away
let state = { popup: "" };
// The live pill (drawLive, below), named here as the clock's first tick asks for its tip.
let liveWait = null, liveKey = "", liveScroll = null, liveTip = "";
const pinnedSaid = () => { const n = (state.live.pins || []).filter((p) => Kit.sameDay(new Date(p.at), new Date())).length; return n ? ` · ${n} pinned` : ""; };
const calendarTip = () => ((state.live || {}).on ? `${Kit.fullDay(new Date())}: today at a glance${pinnedSaid()}` : `${Kit.fullDay(new Date())} — calendar (Super+Shift+K)`);

// What a button shows, written only when it changes: the bar's state and the machine's readings come often, and a
// button's insides replaced between a press and its release lose that click.
function drawn(el, html) {
  if (el.dataset.drawn !== html) { el.innerHTML = html; el.dataset.drawn = html; }
}
$("ask").innerHTML = Icons.launcher();
$("settings").innerHTML = Icons.settings();
drawn($("morgan-ic"), Icons.morgan());
$("power").innerHTML = Icons.power();
$("bell-ic").innerHTML = Icons.bell();
$("clipboard").innerHTML = Icons.clipboard();
$("shot").innerHTML = Icons.camera();

/** What can be left off the bar (Settings, Bar). Settings itself cannot: it is the way back. */
const BAR_ITEMS = BAR_LIST.items; // barlist.js
// On the bar, not in that list, and with a menu all the same (bar.py, item_menu).
const MENU_TOO = ["tray", "settings", "listening", "display"];

/**
 * Health from a tracker, after the weather: steps, last night's sleep, the resting heart rate, or the heart alone, as
 * Settings › Health has it. Nothing until you are signed in and something has been read.
 */
const hm = (min) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;
function drawFitness(f) {
  const el = $("fitness");
  if (!f.connected || f.reading) { drawn(el, ""); el.title = ""; return; }
  const shows = f.shows || "steps";
  const text = shows === "steps" && f.steps != null ? f.steps.toLocaleString() : shows === "sleep" && f.sleep ? hm(f.sleep.asleep)
    : shows === "heart" && f.restingHeartRate != null ? `${Math.round(f.restingHeartRate)}` : "";
  const icon = shows === "steps" ? Icons.steps() : shows === "sleep" ? Icons.moon() : Icons.heart();
  drawn(el, icon + (text ? `<span>${text}</span>` : ""));
  el.title = [f.steps != null ? `${f.steps.toLocaleString()} steps today` : "", f.sleep ? `${hm(f.sleep.asleep)} asleep last night` : "",
    f.restingHeartRate != null ? `Resting heart rate ${Math.round(f.restingHeartRate)}` : ""].filter(Boolean).join(" · ") || "Health";
}

function onState(s) {
  const folded = !!(state.look || {}).trayFold;
  state = s;
  // A button whose popup is out shows it, as a pressed button would.
  const out = { network: "net", bluetooth: "bt", volume: "vol", brightness: "bright", power: "power", battery: "bat", projects: "where", talaris: s.oneDesktop ? "where" : "talaris", notifications: "bell", clipboard: "clipboard", weather: "weather", display: "display", fitness: "fitness" };
  for (const [kind, id] of Object.entries(out)) nodeFor(id).classList.toggle("on", s.popup === kind);
  $("clock").classList.toggle("on", !!s.calendarOpen || s.popup === "today");
  $("ask").classList.toggle("on", !!s.launcherOpen);
  $("settings").classList.toggle("on", !!s.settingsOpen);
  for (const name of ["canvas", "writing", "tasks", "new", "people", "files", "shot", "review"]) $(name).classList.toggle("on", !!(s.panelsOpen || {})[name]);
  nodeFor("news").classList.toggle("on", !!(s.panelsOpen || {}).news);
  // The weekly review's button wears a badge while a review is open with steps left (review_panel.py, `waiting`, `left`).
  // Its badge as Settings has it (bar.reviewBadge): the number is the steps left.
  const left = s.reviewWaiting ? s.reviewLeft || 0 : 0, reviewBadge = (s.look || {}).reviewBadge || "dot";
  $("review").classList.toggle("unread", left > 0);
  $("review").dataset.badge = reviewBadge;
  $("review").querySelector(".dot").textContent = reviewBadge === "count" && left ? (left > 99 ? "99+" : String(left)) : "";
  $("review").title = `Weekly review${!s.reviewWaiting ? "" : left ? `, ${left} step${left === 1 ? "" : "s"} left` : ", ready to mark complete"} (Super+Shift+R)`;
  drawListening();
  drawLive();
  markTray();
  // A display plugged in (displays.py): its button, while there is one; what it shows, in its tip.
  const shown = (s.displays || {}).external || [];
  $("display").hidden = !shown.length;
  if (shown.length) {
    if (!$("display").firstChild) $("display").innerHTML = Icons.display();
    $("display").title = `${shown.map((d) => d.label).join(", ")} — ${(s.displays.mode === "mirror") ? "a copy of this screen" : "beside this screen"}`;
  }
  // The machine's health: the power button's dot, and what it is about in the button's tip.
  const health = s.health || { level: 0, issues: [] };
  if (!$("power").querySelector(".health-dot")) $("power").append(Object.assign(document.createElement("span"), { className: "health-dot" }));
  $("power").dataset.health = String(health.level || 0);
  $("power").title = health.level ? `Power — ${health.issues.map((i) => i.text).join("; ")}` : "Power";
  const look = s.look || {};
  if (!!look.trayFold !== folded) drawTray(trayNow);
  document.body.dataset.shape = look.shape || "strip";
  const m = look.margins || {};
  for (const side of ["top", "right", "bottom", "left"]) document.body.style.setProperty(`--m-${side}`, `${m[side] ?? 0}px`);
  document.body.style.setProperty("--alpha", `${look.opacity ?? 100}%`);
  document.body.dataset.outline = look.outline || "line";
  if (look.shadow) document.body.dataset.shadow = "1"; else delete document.body.dataset.shadow;
  document.body.style.setProperty("--room", `${s.room ?? (look.shadow ? 14 : 0)}px`);
  // Out from hiding, in the bar's own motion: slide, or none.
  // And back into hiding the same way (`leaving`: bar.py, _slide_out), held at the edge until it is taken away.
  {
    const slides = (look.motion || "slide") === "slide" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const away = s.edge === "bottom" ? "translateY(110%)" : "translateY(-110%)";
    const timing = { duration: Math.round(260 * ({ slow: 1.6, normal: 1, fast: .6, fastest: .3 }[look.speed] || 1)), easing: getComputedStyle(document.documentElement).getPropertyValue("--ease").trim() || "ease" };
    if (barLeaving) { barLeaving.cancel(); barLeaving = null; }
    if (s.leaving && slides) barLeaving = $("bar").animate([{ transform: "none" }, { transform: away }], { ...timing, fill: "forwards" });
    else if (s.arrived && slides) $("bar").animate([{ transform: away }, { transform: "none" }], timing);
  }
  if (s.clock && JSON.stringify(s.clock) !== JSON.stringify(clock)) { clock = s.clock; tick(); }
  // Turned on its side (rotation.py): a short date and time, and no numbers beside the icons.
  if (!!s.portrait !== portrait) { portrait = !!s.portrait; document.body.classList.toggle("portrait", portrait); tick(); }
  document.body.dataset.edge = s.edge || "top";
  // The project: its name, its code, or both, as Settings, Bar says.
  const p = s.project || {};
  const shows = ((s.look || {}).project) || "both";
  // Light or dark: the button wears the mode in use, and a press changes it.
  const dark = ((s.theme || {}).mode || "dark") !== "light";
  drawn($("theme"), dark ? Icons.moon() : Icons.sun());
  $("theme").title = dark ? "Dark — switch to light" : "Light — switch to dark";
  // What Settings, Bar has left out, and the space between what is left.
  const hidden = new Set(BAR_ITEMS.filter((id) => !BarLayout.isShown(id, s.look || {}, !!(s.rotation || {}).sensor)));
  // Morgan's button only where Morgan is installed (morgan.py, installed): it is a companion of its own.
  if (s.morganHere === false) hidden.add("morgan");
  // On one desktop the panels are in the Talaris menu (the pill), not each a button: Morgan and New stay.
  if (s.oneDesktop) for (const id of ["tasks", "people", "files", "canvas", "writing", "talaris"]) hidden.add(id);
  // The weekly review's button only while a review is open and not done, if Settings, Bar says so — or while it is out.
  if ((s.look || {}).reviewShows === "open" && !s.reviewWaiting && !(s.panelsOpen || {}).review) hidden.add("review");
  for (const id of BAR_ITEMS) nodeFor(id).classList.toggle("bar-hidden", hidden.has(id));
  // Where you are (location.py): the weather after the clock, and a pin while anything else looks.
  const where = s.location || {};
  const w = where.weather;
  // The sky, the temperature, or both, as its right-click menu or Settings, Bar has it (bar.weatherShows).
  const weatherShows = (s.look || {}).weatherShows || "both";
  drawn($("weather"), w ? (weatherShows !== "temp" ? Icons.sky(w.icon, w.day) : "") + (weatherShows !== "sky" ? `<span>${w.temp}°</span>` : "") : "");
  $("weather").title = w ? `${w.sky}, ${w.temp}${w.unit}` : "";
  drawFitness(s.fitness || {});
  $("loc").hidden = !where.looking;
  if (where.looking) { drawn($("loc"), Icons.pin_place()); $("loc").title = "Something is using your location"; }
  $("clock").classList.toggle("bar-hidden", hidden.has("day") && hidden.has("time"));
  // Turning the screen (rotation.py): wherever there is a built-in screen to turn, and Settings, Bar shows it (by
  // itself where a sensor turns it, by choice elsewhere). A press turns it a quarter and holds it there; while it
  // would follow the device and is held, a right-click follows the device again.
  // The on-screen keyboard (keyboard.py), where there is one: up or away, into whatever has the keys. A field's own
  // button does the same where there is a field; this one is there for every other place (a page, a canvas).
  const kb = s.keyboard || {};
  $("osk").hidden = !kb.on;
  if (kb.on) {
    drawn($("osk"), Icons.keyboard());
    $("osk").classList.toggle("on", !!kb.up);
    $("osk").title = kb.up ? "Put the keyboard away" : "Keyboard";
  }
  const rot = s.rotation || {};
  $("rotate").hidden = !rot.on;
  if (rot.on) {
    drawn($("rotate"), Icons.refresh());
    const held = rot.auto && rot.locked;
    $("rotate").title = "Turn the screen" + (held ? " — held; right-click to follow the device again" : "");
  }
  document.body.style.setProperty("--bar-gap", `${(s.look || {}).spacing ?? 4}px`);
  if (look.shape === "pills" && (look.spread || "sides") !== "sides") document.body.dataset.spread = look.spread; else delete document.body.dataset.spread;
  document.body.style.setProperty("--between", `${look.between ?? 8}px`);
  info = s.info || {};
  arrange(look);
  drawLibrary();
  requestAnimationFrame(tellOsk);
  // In portrait, the project by its name alone.
  drawWhere(s, p, portrait ? "name" : shows);
  // On one desktop the mark is the Talaris menu's button, and wears its badge.
  const menu = s.oneDesktop ? BarItems.menuBadge({ look: s.look, news: s.newsUnread }) : { how: "none", n: 0 };
  $("where").dataset.badge = menu.how;
  $("where").classList.toggle("unread", menu.n > 0);
  if (s.oneDesktop) {
    $("where").querySelector(".dot").textContent = menu.how === "count" && menu.n ? (menu.n > 99 ? "99+" : String(menu.n)) : "";
    $("where").title = `Talaris: ${menu.says || p.name || "Home"}`;
  }
  // Morgan's button wears what Morgan is doing: listening, thinking, speaking.
  const now = s.morgan || "absent";
  $("morgan").dataset.state = now;
  $("morgan").classList.toggle("absent", now === "absent");
  $("morgan").classList.toggle("on", !!s.morganOpen);
  $("morgan").classList.toggle("hers", !!s.morganHers);
  // Its icon says whether it listens for its name (its right-click menu stops and starts it): arcs, or its ring.
  drawn($("morgan-ic"), now === "absent" || s.morganMuted ? Icons.morgan(now !== "absent" && !!s.morganSees) : Icons.morganHears(!!s.morganSees));
  $("morgan").title = now === "absent" ? "Morgan is not running"
    : ({ listening: "Morgan is listening", transcribing: "Morgan is listening", thinking: "Morgan is thinking",
         consulting: "Morgan is asking Claude", speaking: "Morgan is speaking" })[now] || (s.morganMuted ? (s.morganWhy === "battery" ? "Morgan isn't listening: on battery" : "Morgan isn't listening") : "Morgan, listening (Super+Shift+M)");
  if (now !== "absent" && s.morganSees) {
    const { names = [], unknown = 0 } = s.morganSight || {};
    $("morgan").title += ` · ${names.length || unknown ? `sees ${[...names, ...(unknown ? ["someone she doesn't know"] : [])].join(" and ")}` : "camera on"}`;
  }
  for (const [id, kind] of [["vol", "volume"], ["power", "power"], ["net", "network"], ["bt", "bluetooth"], ["bell", "notifications"]]) {
    $(id).classList.toggle("on", s.popup === kind);
  }
  // The bell wears a dot while anything is unread; its tip says how many.
  const unread = s.unread || 0;
  $("bell").classList.toggle("unread", unread > 0);
  $("bell").dataset.badge = (s.look || {}).badge || "dot";
  $("bell").querySelector(".dot").textContent = (s.look || {}).badge === "count" && unread ? (unread > 9 ? "+" : String(unread)) : "";
  bellUnread = unread;
  if (bellSnoozed !== !!s.snoozed) { bellSnoozed = !!s.snoozed; $("bell-ic").innerHTML = bellSnoozed ? Icons.bellOff() : Icons.bell(); }
  timers = s.timers || [];
  tickBell();
}

function onMachine(m) {
  const net = m.network || {};
  drawn($("net-ic"), net.kind === "wifi" ? Icons.wifi(net.signal) : net.kind === "ethernet" ? Icons.ethernet() : Icons.offline());
  $("net-n").textContent = net.kind === "wifi" && net.signal != null ? `${net.signal}%` : "";
  $("net").title = net.kind === "none" ? "Offline" : `${net.name}${net.signal != null ? ` · ${net.signal}%` : ""}`;

  const bt = m.bluetooth || {};
  $("bt").hidden = !bt.present;
  if (bt.present) {
    drawn($("bt"), Icons.bluetooth(bt.powered));
    $("bt").title = !bt.powered ? "Bluetooth off" : bt.connected.length ? `Bluetooth: ${bt.connected.join(", ")}` : "Bluetooth on, nothing connected";
  }

  const vol = m.volume || {};
  $("vol").hidden = !vol.present;
  if (vol.present) {
    drawn($("vol-ic"), Icons.volume(vol.level, vol.muted));
    $("vol-n").textContent = vol.muted ? "" : `${vol.level}%`;
    $("vol").title = vol.muted ? "Muted" : `Volume ${vol.level}% — scroll to change`;
  }

  // The screen's brightness (machine.py): scrolled on to change it, as the volume is.
  const br = m.brightness || {};
  $("bright").hidden = !br.present;
  if (br.present) {
    drawn($("bright-ic"), Icons.brightness(br.level));
    $("bright-n").textContent = `${br.level}%`;
    $("bright").title = `Brightness ${br.level}% — tap or scroll to change`;
  }

  const bat = m.battery || {};
  $("bat").hidden = !bat.present;
  if (bat.present) {
    const charging = bat.state === "charging";
    const plugged = !!bat.plugged || charging || bat.state === "full";
    drawn($("bat-ic"), Icons.battery(bat.level, charging, plugged));
    $("bat-n").textContent = `${bat.level}%`;
    // On the battery: yellow under 40%, red under 20%. Plugged in, it is filling, and plain again.
    $("bat").classList.toggle("warn", bat.level < 40 && bat.level >= 20 && !plugged);
    $("bat").classList.toggle("low", bat.level < 20 && !plugged);
    $("bat").title = `Battery ${bat.level}% · ${charging ? "charging" : plugged ? "plugged in" : "on battery"}`;
  }
}

// The clock keeps its own time; the process has nothing to add to it.
// The clock keeps its own time, in the shape Settings gives it: 12 or 24
// hours, seconds or not, and the date in one of a few orders, or none.
let clock = { hours: "12", seconds: false, date: "weekday-month-day" };
let ticking = null;
function dateText(now, style) {
  const wd = Kit.dayName(now), mo = Kit.monthName(now, "short"), d = now.getDate();
  switch (style) {
    case "full": return `${Kit.dayName(now, "long")}, ${Kit.monthName(now, "long")} ${d}`;
    case "weekday-day-month": return `${wd} ${d} ${mo}`;
    case "month-day": return `${mo} ${d}`;
    case "day-month": return `${d} ${mo}`;
    case "iso": return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    case "off": return "";
    default: return `${wd}, ${mo} ${d}`;
  }
}
let portrait = false;
/** The date's badge (bar.todayBadge): the tasks pinned today and the musings not yet answered, or those alone (todayCounts). They are over with the day, whether or not anything said so. */
function drawPinned(now = new Date()) {
  const look = (state || {}).look || {}, l = (state || {}).live || {}, n = l.on ? [...(look.todayCounts === "new" ? [] : l.pins || []).map((p) => p.at), ...(l.musings || [])].filter((at) => Kit.sameDay(new Date(at), now)).length : 0;
  const badge = look.todayBadge || "dot", c = $("clock");
  c.classList.toggle("unread", n > 0);
  c.dataset.badge = badge;
  c.classList.toggle("pictured", l.pictured === true);
  c.querySelector(".dot").textContent = badge === "count" && n ? String(n) : "";
}
function tick() {
  clearTimeout(ticking);
  const now = new Date();
  // Short in portrait: 11/14 and 1:22, whatever the date's style or the seconds.
  $("day").textContent = portrait && clock.date !== "off" ? `${now.getMonth() + 1}/${now.getDate()}` : dateText(now, clock.date);
  $("time").textContent = portrait
    ? (clock.hours === "24" ? `${now.getHours()}`.padStart(2, "0") : `${now.getHours() % 12 || 12}`) + `:${String(now.getMinutes()).padStart(2, "0")}`
    : now.toLocaleTimeString("en-US", { // look: the bar's clock keeps the shape Settings gives it (2-digit hours, seconds), not the kit's
      hour: clock.hours === "24" ? "2-digit" : "numeric", minute: "2-digit",
      ...(clock.seconds ? { second: "2-digit" } : {}), hour12: clock.hours !== "24",
    });
  if (!liveTip) $("clock").title = calendarTip();
  drawPinned(now);
  const wait = clock.seconds && !portrait ? 1000 - now.getMilliseconds() : 60000 - (now.getSeconds() * 1000 + now.getMilliseconds());
  ticking = setTimeout(tick, wait + 20);
}
tick();

$("vol").addEventListener("click", () => bridge && bridge.popup("volume"));
$("vol").addEventListener("wheel", (e) => {
  if (!bridge) return;
  e.preventDefault();
  bridge.volume(e.deltaY < 0 ? "+5" : "-5");
}, { passive: false });
$("bright").addEventListener("click", () => bridge && bridge.popupAt("brightness", under("bright")));
$("bright").addEventListener("wheel", (e) => {
  if (!bridge) return;
  e.preventDefault();
  bridge.brightness(e.deltaY < 0 ? "+5" : "-5");
}, { passive: false });
$("power").addEventListener("click", () => bridge && bridge.popup("power"));
$("bat").addEventListener("click", () => bridge && bridge.popupAt("battery", under("bat")));
$("display").addEventListener("click", () => bridge && bridge.popupAt("display", under("display")));
// The project's pill, drawn again only when what it shows changes: the bar's state comes often (Morgan, the
// machine, a popup), and a pill emptied and refilled between a press and its release loses that click.
let whereDrawn = "", oneDesktop = false;
function drawWhere(s, p, shows) {
  oneDesktop = !!s.oneDesktop;
  const key = JSON.stringify([shows, p.name, p.code, !!s.demo, s.theme, (s.look || {}).font, !!s.oneDesktop]);
  if (key === whereDrawn) return;
  whereDrawn = key;
  $("where").innerHTML = "";
  $("where").classList.toggle("mark", !!s.oneDesktop);
  if (s.oneDesktop) {
    // One desktop: Talaris's mark, its menu the panels and the project they show.
    $("where").innerHTML = `${Icons.talaris()}<span class="dot"></span>`;
    return;
  }
  if (shows !== "code" || !p.code) {
    // No longer than "Board of Education" in the bar's own type, measured as it is drawn, so a change of
    // typeface or size moves the limit with it; a longer name ends in an ellipsis (its tip says it whole).
    const nm = Object.assign(document.createElement("span"), { className: "nm", textContent: "Board of Education" });
    $("where").append(nm);
    nm.style.maxWidth = `${Math.ceil(nm.getBoundingClientRect().width) + 1}px`;
    nm.textContent = p.name || "Home";
  }
  if (p.code && shows !== "name") {
    const code = document.createElement("span");
    code.className = "code" + (shows === "code" ? " alone" : "");
    code.textContent = p.code;
    $("where").append(code);
  }
  // Its tip says it in full, whichever the bar shows.
  $("where").title = `${p.name || "Home"}${p.code ? ` · ${p.code}` : ""} — projects`;
  if (s.demo) {
    const badge = document.createElement("span");
    badge.className = "demo-badge";
    badge.textContent = "DEMO";
    badge.title = "The demo: made up, none of it yours (Settings, Modes to leave)";
    $("where").append(badge);
  }
}
// The project's name: the projects, to switch between.
$("where").addEventListener("click", () => bridge && bridge.popupAt(oneDesktop ? "talaris" : "projects", under("where")));
// A project gone to (bar.py, went): its name flashes, again from the start if it already was.
function flashWhere() {
  const w = $("where");
  w.classList.remove("flash");
  void w.offsetWidth;
  w.classList.add("flash");
}
$("where").addEventListener("animationend", () => $("where").classList.remove("flash"));
$("ask").addEventListener("click", () => bridge && bridge.launcher(""));
$("settings").addEventListener("click", () => bridge && bridge.settings());
$("theme").addEventListener("click", () => bridge && bridge.themeMode());
$("morgan").addEventListener("click", () => bridge && bridge.morgan());
// The canvas, the writing surface, People, Tasks and New: panels from the bar like the rest.
$("people").innerHTML = Icons.people();
$("files").innerHTML = Icons.library();
$("tasks").innerHTML = Icons.tasks();
$("new").innerHTML = Icons.plus();
$("new").addEventListener("click", () => bridge && bridge.openPanel("new"));
$("people").addEventListener("click", () => bridge && bridge.openPanel("people"));
$("files").addEventListener("click", () => bridge && bridge.openPanel("files"));
$("canvas").innerHTML = Icons.canvas();
$("writing").innerHTML = Icons.writing();
// Listening (listen.py): on — a red dot and how long, pressed to stop; being distilled; or drafts waiting, pressed to review.
let listenTick = null;
function drawListening() {
  const l = (state && state.listening) || {};
  const b = $("listening");
  b.classList.toggle("on", !!l.up && !l.paused);
  // The live pill says it instead (drawLive), where there is one; what waits for review stays here.
  const onPill = !!(state.live || {}).on;
  b.hidden = !l.waiting && !l.up && !l.busy || (onPill && (l.up || l.busy));
  const show = () => {
    const secs = Math.max(0, Math.floor((Date.now() - (l.since || Date.now())) / 1000));
    const two = (n) => String(n).padStart(2, "0");
    b.textContent = secs >= 3600 ? `${Math.floor(secs / 3600)}:${two(Math.floor(secs / 60) % 60)}:${two(secs % 60)}` : `${Math.floor(secs / 60)}:${two(secs % 60)}`;
  };
  clearInterval(listenTick);
  listenTick = null;
  if (b.hidden) return;
  b.classList.toggle("continues", !!(l.up && l.continues));
  b.classList.toggle("held", !!l.held);
  const held = l.held ? ` · holding ${Math.max(1, Math.round(l.held / 60))} min` : "";
  const heldTip = l.held ? " Morgan is out of reach: what was said is held in memory and sent when it is back." : "";
  if (l.up && l.paused) { b.textContent = "Paused"; b.title = "Listening is paused: nothing is heard. Press to go on, or stop."; }
  else if (l.up) { const tick = () => { show(); if (held) b.textContent += held; }; tick(); listenTick = setInterval(tick, 1000); b.title = l.continues ? "Listening, continuing an earlier meeting — press for stop, discard or continue" : "Listening — press for stop, discard or continue. Nothing is recorded."; b.title += heldTip; }
  else if (l.busy && l.held) { b.textContent = `Waiting for Morgan${held}`; b.title = `What was said is held in memory until Morgan is in reach again (up to ten minutes), then distilled.`; }
  else if (l.busy) { b.textContent = "Distilling…"; b.title = "What was heard is being distilled into a draft for your review"; }
  else if (l.waiting) { b.textContent = `${l.waiting} meeting${l.waiting === 1 ? "" : "s"} to review`; b.title = "Meetings from listening, unreviewed — press to review"; }
}
/**
 * The live pill (livepill.js): one thing happening, said where the date is. Drawn as the state comes, and again by
 * itself only when what it says would change.
 */
let liveSaid = "";
function drawLive() {
  clearTimeout(liveWait);
  liveWait = null;
  drawPinned();
  const live = state.live || {};
  const p = live.on ? LivePill.pick({ live, listening: state.listening, timers: state.timers || [] }) : { kind: "", next: 0 };
  if (p.next > 0) liveWait = setTimeout(drawLive, Math.min(p.next + 20, 6 * 3600000));
  const box = $("live"), was = liveKey;
  liveKey = p.key || "";
  $("slot").classList.toggle("live", !!p.kind);
  $("slot").classList.toggle("room", !!live.on && !!$("day").textContent && !$("day").classList.contains("bar-hidden"));
  box.hidden = !p.kind;
  liveTip = p.title || "";
  const tip = liveTip ? `${liveTip} (press for today)` : calendarTip();
  if (($("clock").dataset.tip || $("clock").title) !== tip) $("clock").title = tip;
  if (!p.kind) { stopLiveScroll(); return; }
  const muted = p.kind === "level" && p.level.muted;
  box.className = [p.kind, p.hearing ? "hearing" : "", muted ? "muted" : "", (state.listening || {}).held ? "held" : ""].filter(Boolean).join(" ");
  if (p.kind === "level") {
    const v = p.level, icon = v.kind === "volume" ? Icons.volume(v.level, v.muted) : v.kind === "mic" ? Icons.mic(v.muted) : Icons.brightness(v.level);
    drawn($("live-ic"), icon);
    // Kept while the key is held, so the level slides from one press to the next.
    if (!$("live-t").querySelector(".lv")) $("live-t").innerHTML = '<span class="lv track"><i></i></span><span class="lvn"></span>';
    $("live-t").querySelector("i").style.width = `${Math.min(100, v.level)}%`;
    $("live-t").querySelector(".lvn").textContent = String(v.level);
  } else {
    drawn($("live-ic"), { code: Icons.lock, event: Icons.event, timer: Icons.timer, pin: Icons.pin, muse: Icons.morgan }[p.kind]?.() || "");
    if ($("live-t").textContent !== p.text || $("live-t").firstElementChild) $("live-t").textContent = p.text;
  }
  // As wide as the date, or as the least a word needs: told by the page's own layout, once it is laid out.
  const wide = p.kind !== "level" && $("live-t").getBoundingClientRect().width > $("live-w").clientWidth + 1;
  $("live-w").classList.toggle("long", wide);
  if (liveKey !== was) stopLiveScroll();
  // Once for each thing: not again when a level or a code has come and gone over it.
  if (wide && liveSaid !== liveKey) { liveSaid = liveKey; scrollLive(); }
}
function stopLiveScroll() {
  if (liveScroll) liveScroll.cancel();
  liveScroll = null;
  $("live-w").classList.remove("by");
}
/** The words past, once, at a reading pace, and back to their start. */
function scrollLive() {
  const over = $("live-t").getBoundingClientRect().width - $("live-w").clientWidth;
  if (liveScroll || over < 2 || document.documentElement.dataset.motion === "none" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // A moment to read its start, along at 45 pixels a second, a moment at its end, and quickly back.
  const far = over + 12, hold = 1200, along = far / 45 * 1000, back = 350, all = hold + along + hold + back;
  const there = `translateX(${-far}px)`;
  liveScroll = $("live-t").animate([{ transform: "none", offset: 0 }, { transform: "none", offset: hold / all },
    { transform: there, offset: (hold + along) / all }, { transform: there, offset: (all - back) / all }, { transform: "none", offset: 1 }], { duration: all });
  $("live-w").classList.add("by");
  liveScroll.onfinish = stopLiveScroll;
}
$("clock").addEventListener("pointerenter", () => { if ($("live-w").classList.contains("long") && !$("live").hidden) scrollLive(); });
$("listening").addEventListener("click", (e) => {
  if (!bridge) return;
  const r = e.currentTarget.getBoundingClientRect();
  bridge.listen(r.left + r.width / 2);
});
$("review").innerHTML = `${Icons.review()}<span class="dot"></span>`;
$("review").addEventListener("click", () => bridge && bridge.openPanel("review"));
$("canvas").addEventListener("click", () => bridge && bridge.openPanel("canvas"));
$("tasks").addEventListener("click", () => bridge && bridge.openPanel("tasks"));
$("writing").addEventListener("click", () => bridge && bridge.openPanel("writing"));
// The date and time open the calendar, and it lights them while it is out.
// With the live pill, today (today.js), the calendar a press further.
$("clock").addEventListener("click", () => bridge && ((state.live || {}).on ? bridge.popupAt("today", under("clock")) : bridge.calendar()));
// The weather, in the clock: its own popup (the hours, and the days), not the calendar.
$("weather").addEventListener("click", (e) => { e.stopPropagation(); if (bridge) bridge.popupAt("weather", under("weather")); });
// Health (the core's fitness.ts): its own popup, the rest of the day's health.
$("fitness").addEventListener("click", (e) => { e.stopPropagation(); if (bridge) bridge.popupAt("fitness", under("fitness")); });
// Wi-Fi and Bluetooth open centered under their buttons.
const under = (id) => { const r = $(id).getBoundingClientRect(); return r.left + r.width / 2; };
$("net").addEventListener("click", () => bridge && bridge.popupAt("network", under("net")));
$("bt").addEventListener("click", () => bridge && bridge.popupAt("bluetooth", under("bt")));
// Morgan's timers and reminders: while any is set, a dot pulses at the
// bell's shoulder; the tip says how many and which is next. The countdowns
// themselves are in the bell's list and Morgan's panel, where there is room
// for more than one.
let timers = [], bellUnread = 0, bellSnoozed = false;
function tickBell() {
  const now = Date.now();
  const live = timers.filter((t) => t.at > now).sort((a, b) => a.at - b.at);
  $("bell").classList.toggle("timing", live.length > 0);
  const next = live[0];
  const due = next ? `${live.length > 1 ? `${live.length} set, next: ` : ""}${next.text || "Timer"} at ${Kit.future(next.at)}` : "";
  $("bell").title = [bellSnoozed ? "Notifications snoozed" : "Notifications", bellUnread ? `${bellUnread} unread` : "", due].filter(Boolean).join(" · ");
}
// Every half minute is enough to put the dot out after the last one is due (Morgan's word on it comes sooner).
setInterval(() => { if (timers.length) tickBell(); }, 30000);

$("bell").addEventListener("click", () => bridge && bridge.popupAt("notifications", under("bell")));
$("clipboard").addEventListener("click", () => bridge && bridge.popupAt("clipboard", under("clipboard")));
// The screenshot panel, as Print opens it (screenshot.py).
$("shot").addEventListener("click", () => bridge && bridge.screenshot());

// The tray: running applications' icons. A press opens the application (or,
// for one that is only a menu, its menu); the middle button is its second
// action; the right one, its menu, under it.
// Folded (Settings, Bar), they are one icon that opens a pane of them under it.
let trayNow = [];
// The tray's button lit while its pane, or a menu from it, is out; an icon
// lit while its own menu is.
function markTray() {
  // A bar item's own menu (bar.py, item_menu) is shown in the tray's dropdown, as "bar:<item>": that item lit, not the tray.
  const barMenu = state.popup === "tray" && String(state.trayItem || "").startsWith("bar:");
  const own = barMenu ? state.trayItem.slice(4) : "";
  for (const b of document.querySelectorAll(".tray-item")) {
    const out = b.classList.contains("tray-fold") ? state.popup === "trayicons" || (state.popup === "tray" && !barMenu) : state.popup === "tray" && b.dataset.id === state.trayItem;
    b.classList.toggle("on", out);
  }
  for (const id of [...BAR_ITEMS, ...MENU_TOO]) {
    const node = id === "tray" ? $("tray").querySelector(".tray-fold") : $(id);
    if (node) node.classList.toggle("menu-on", id === own);
  }
}
function drawTray(items) {
  trayNow = items;
  const shown = items.filter((i) => !i.hidden);
  if ((state.look || {}).trayFold) {
    if (!shown.length) { $("tray").replaceChildren(); return; }
    const b = document.createElement("button");
    b.className = "bar-item tray-item tray-fold" + (shown.some((i) => i.status === "NeedsAttention") ? " attention" : "");
    b.dataset.id = "";
    b.title = shown.map((i) => i.title).join(", ");
    b.innerHTML = Icons.tray();
    b.addEventListener("click", () => { const r = b.getBoundingClientRect(); if (bridge) bridge.trayPane(r.left + r.width / 2); });
    $("tray").replaceChildren(b);
    markTray();
    return;
  }
  $("tray").replaceChildren(...shown.map((i) => {
    const b = document.createElement("button");
    b.className = "bar-item tray-item" + (i.status === "NeedsAttention" ? " attention" : "");
    b.dataset.id = i.id;
    b.title = i.tooltip ? `${i.title}: ${i.tooltip}` : i.title;
    const img = document.createElement("img");
    img.src = i.icon;
    img.alt = "";
    b.append(img);
    const x = () => { const r = b.getBoundingClientRect(); return r.left + r.width / 2; };
    b.addEventListener("click", () => bridge && bridge.trayDo(i.id, "activate", x()));
    b.addEventListener("auxclick", (e) => { if (e.button === 1 && bridge) bridge.trayDo(i.id, "secondary", x()); });
    b.addEventListener("contextmenu", (e) => { e.preventDefault(); if (bridge) bridge.trayDo(i.id, "menu", x()); });
    return b;
  }));
  markTray();
}

// ---------------------------------------------------------------- the order of things on it
//
// The pills (barlayout.js) as Settings keeps them, and rearranged by dragging
// an item along the bar: into another pill, or, where pills are drawn, into
// the open between two of them for a pill of its own. A press that does not
// move is the item's own (a click); one held with Ctrl is the bar's (tuck).

const regions = () => [...document.querySelectorAll("[data-region]")];
const unitsIn = (pill) => [...pill.children].map((c) => c.id).filter(BarLayout.known);
/** The arrangement as it stands on the page. */
const standing = () => Object.fromEntries(regions().map((r) => [r.dataset.region, [...r.children].filter((p) => p.classList.contains("pill")).map(unitsIn).filter((p) => p.length)]));
const newPill = () => Object.assign(document.createElement("div"), { className: "pill" });
/** An item's own node: the bar's, a space, or one of the library's, made as it is first wanted. */
const made = {};
function nodeFor(id) {
  if (made[id] || !(BarLayout.isSpace(id) || BarLayout.isFill(id) || BarLayout.LIBRARY[id])) return made[id] || $(id);
  if (BarLayout.isFill(id)) return (made[id] = Object.assign(document.createElement("span"), { id, hidden: true }));
  // The open applications: several buttons, not one.
  if (id === "apps") return (made[id] = Object.assign(document.createElement("span"), { id }));
  const node = document.createElement(BarLayout.isSpace(id) ? "span" : "button");
  node.id = id;
  node.className = BarLayout.isSpace(id) ? "space" : "bar-item lib";
  if (!BarLayout.isSpace(id)) node.addEventListener("click", () => bridge && LIB_OPENS[id] && LIB_OPENS[id]());
  return (made[id] = node);
}

/** The bar laid out in the pills kept: left alone if it stands so already. */
function arrange(look) {
  if (dragging) return;
  const want = BarLayout.pills(look);
  if (JSON.stringify(want) !== JSON.stringify(standing())) {
    const fresh = new Set();
    for (const host of regions()) {
      const pills = want[host.dataset.region].map((ids) => { const p = newPill(); p.append(...ids.map(nodeFor).filter(Boolean)); fresh.add(p); return p; });
      // What is no item of its own goes with one: what waits for review with the clock, the rest before the right's first.
      host.prepend(...pills);
    }
    $("clock").before($("listening"));
    const end = document.querySelector('[data-region="end"]');
    if (!want.end.length) { const p = newPill(); fresh.add(p); end.prepend(p); }
    end.querySelector(".pill").prepend($("display"));
    for (const host of regions()) for (const c of [...host.children]) if (!fresh.has(c)) c.remove();
  }
  markPills();
}
const seen = (c) => c.id && !c.hidden && getComputedStyle(c).display !== "none";
/** What a pill's looks go by: how much it holds, and whether the project's name is its end. */
function markPills() {
  let first = true;
  const filled = new Set(), there = new Set(); // The regions with a pill that fills, and with any to see.
  for (const pill of document.querySelectorAll(".pill")) {
    const shown = [...pill.children].filter(seen), items = shown.filter((c) => !BarLayout.isSpace(c.id));
    pill.style.setProperty("--n", String(items.length || 1));
    const lead = shown[0] && shown[0].id === "where";
    const how = BarLayout.fills([...pill.children].map((c) => c.id)), region = pill.parentElement.dataset.region;
    if (how) pill.dataset.fill = how; else delete pill.dataset.fill;
    if (items.length) { there.add(region); if (how) filled.add(region); }
    // Not at the pill's end if the items lie away from it.
    pill.classList.toggle("lead", !!lead && (!how || how === "left"));
    pill.classList.toggle("solo", items.length === 1);
    if (first && shown.length) { document.body.classList.toggle("where-first", !!lead); first = false; }
    middling.observe(pill);
    for (const c of items) middling.observe(c);
  }
  // One fills what is open beside it, and the rest stay: the middle in the middle, unless it is what fills, or there is
  // none — then, as where the pills lie some other way than by region, they are all one row.
  if (!filled.size) delete document.body.dataset.flex;
  else document.body.dataset.flex = document.body.dataset.spread || filled.has("middle") || !there.has("middle") ? "row" : "region";
  evenSpaces();
}
/**
 * Two spaces in a filled pill hold its middle in the middle of it, whatever stands either side: the space by the
 * narrower side is given the difference first, and what is left is shared.
 */
function evenSpaces() {
  for (const pill of document.querySelectorAll(".pill")) {
    const shown = [...pill.children].filter(seen), spaces = shown.filter((c) => BarLayout.isSpace(c.id));
    for (const s of spaces) s.style.removeProperty("--even");
    if (spaces.length !== 2 || !(pill.dataset.fill || (document.body.dataset.spread === "fill" && !document.body.dataset.flex))) continue;
    const box = pill.getBoundingClientRect(), [a, b] = spaces.map((s) => s.getBoundingClientRect());
    const more = (a.left - box.left) - (box.right - b.right);
    spaces[more > 0 ? 1 : 0].style.setProperty("--even", `${Math.abs(more)}px`);
  }
}
const middling = new ResizeObserver(() => evenSpaces());

// ------------------------------------------------------------ the library (baritems.js)

const LIB_OPENS = {
  next: () => bridge.popupAt("today", under("next")), timer: () => bridge.popupAt("today", under("timer")),
  due: () => bridge.openPanel("tasks"), news: () => bridge.openPanel("news"), talaris: () => bridge.popupAt("talaris", under("talaris")), count: () => bridge.calendar(), zone: () => bridge.calendar(),
  music: () => bridge.playPause(), sun: () => bridge.popupAt("weather", under("sun")), moon: () => bridge.popupAt("weather", under("moon")),
  sleep: () => bridge.popupAt("fitness", under("sleep")), pulse: () => bridge.popupAt("fitness", under("pulse")),
  ...Object.fromEntries(["feels", "rain", "hilo", "tomorrow"].map((id) => [id, () => bridge.popupAt("weather", under(id))])),
  ...Object.fromEntries(["steps", "heart", "score", "hrv", "oxygen", "tracker"].map((id) => [id, () => bridge.popupAt("fitness", under(id))])),
  free: () => bridge.popupAt("today", under("free")), week: () => bridge.calendar(), left: () => bridge.popupAt("battery", under("left")), watts: () => bridge.popupAt("battery", under("watts")),
  ...Object.fromEntries(["cpu", "mem", "temp", "disk", "speed", "fan", "load", "uptime", "updates"].map((id) => [id, () => bridge.popupAt("power", under(id))])),
};
let libWait = null, info = {};
/** What each says now, and when next to ask: with the minute, or by the second while a timer counts. */
function drawLibrary() {
  clearTimeout(libWait);
  const now = Date.now(), shown = Object.keys(BarLayout.LIBRARY).filter((id) => id !== "apps" && made[id] && !made[id].classList.contains("bar-hidden"));
  let next = 60000 - (now % 60000) + 20, came = false;
  for (const id of shown) {
    const said = BarItems.say(id, { now, look: state.look, info, live: state.live, timers: state.timers || [], news: state.newsUnread, answering: state.newsAnswering, fitness: state.fitness, clock });
    const node = made[id], was = node.childElementCount;
    if (!said) node.replaceChildren();
    else {
      const icon = said.sky ? Icons.sky(said.sky, true) : said.icon === "battery" ? Icons.battery(100, false) : !said.icon ? "" : said.icon.startsWith("<") ? said.icon : Icons[said.icon]();
      if (!node.firstChild) node.innerHTML = '<span class="i"></span><span class="t"></span>';
      drawn(node.querySelector(".i"), icon);
      node.querySelector(".i").hidden = !icon;
      if (node.querySelector(".t").textContent !== said.text) node.querySelector(".t").textContent = said.text;
      node.querySelector(".t").hidden = !said.text;
      if (said.badge) {
        // As the bell's.
        if (!node.querySelector(".dot")) node.append(Object.assign(document.createElement("span"), { className: "dot" }));
        node.dataset.badge = said.badge.how;
        node.classList.toggle("unread", said.badge.n > 0);
        node.querySelector(".dot").textContent = said.badge.how !== "count" || !said.badge.n ? "" : said.badge.n > 99 ? "99+" : String(said.badge.n);
      }
      node.title = said.title || "";
      node.classList.toggle("late", !!said.warn);
      node.classList.toggle("bad", !!said.bad);
      if (said.every) next = Math.min(next, said.every - (now % said.every) + 10);
    }
    node.classList.toggle("steady", ["cpu", "mem", "speed", "watts", "load"].includes(id));
    if (!!was !== !!node.childElementCount) came = true;
  }
  if (came) markPills();
  if (shown.length) libWait = setTimeout(drawLibrary, next);
}

// ------------------------------------------------------------ the applications
//
// The dock's own (dock.py): pressed, rested on and right-clicked, each does what it does there. Each button stays the
// same one for as long as its application is there, and only its marks change: a press gives a window the keys, and a
// button made anew between that and the release would lose the click.

const appNodes = new Map();  // key -> { b, face }
const APP_REST_MS = 350, APP_NEXT_MS = 60;
let appSoon = 0, appSeen = false;
function appNode(app) {
  const had = appNodes.get(app.key), face = JSON.stringify([app.name, app.icon, app.doc]);
  const b = had ? had.b : appButton(app.key);
  if (!had || had.face !== face) {
    AppItem.face(b, app);
    b.setAttribute("aria-label", app.name);
    appNodes.set(app.key, { b, face });
  }
  const tip = AppItem.tip(app);
  if (b.dataset.said !== tip) { b.dataset.said = tip; if (tip) b.title = tip; else b.removeAttribute("title"); }
  AppItem.marks(b, app);
  b.classList.toggle("lit", !!app.lit);
  return b;
}
function appButton(key) {
  const b = Object.assign(document.createElement("button"), { className: "bar-item app" });
  const middle = () => { const r = b.getBoundingClientRect(); return r.left + r.width / 2; };
  const quiet = () => { clearTimeout(appSoon); appSeen = false; if (bridge) bridge.appPreview("", 0, 0, 0); };
  b.addEventListener("pointerenter", (e) => {
    clearTimeout(appSoon);
    if (e.pointerType === "touch") return;
    appSoon = setTimeout(() => {
      if (!bridge || dragging) return;
      const r = nodeFor("apps").getBoundingClientRect();
      bridge.appPreview(key, middle(), r.left / innerWidth, r.right / innerWidth);
      appSeen = true;
    }, appSeen ? APP_NEXT_MS : APP_REST_MS);
  });
  b.addEventListener("pointerleave", () => clearTimeout(appSoon));
  b.addEventListener("pointerdown", quiet);
  b.addEventListener("click", (e) => bridge && bridge.appPress(key, e.shiftKey ? "shift" : e.ctrlKey ? "ctrl" : ""));
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (bridge) bridge.appMenu(key, middle());
  });
  return b;
}
/** Between one section and the next (dock.py, SECTIONS), which are three. */
const appLines = [0, 1].map(() => Object.assign(document.createElement("i"), { className: "line" }));
let appFocused = "";
function drawApps(apps) {
  const host = nodeFor("apps"), was = host.childElementCount, groups = AppItem.sections(apps);
  const want = groups.flatMap((g, i) => (i ? [appLines[i - 1], ...g.map(appNode)] : g.map(appNode)));
  for (const line of appLines.slice(Math.max(0, groups.length - 1))) line.remove();
  for (const [key, { b }] of appNodes) if (!want.includes(b)) { appNodes.delete(key); b.remove(); }
  // Put in place only where it is not: one taken out and put back would lose the pointer.
  want.forEach((b, i) => { if (host.children[i] !== b) host.insertBefore(b, host.children[i] || null); });
  if (!!was !== !!want.length) markPills();
  // The one gone to brought into sight, if it is scrolled out of it; only then, so it stays where it was scrolled to.
  const now = (apps.find((a) => a.windows.some((w) => w.focused)) || {}).key || "";
  if (now && now !== appFocused) appNodes.get(now).b.scrollIntoView({ block: "nearest", inline: "nearest" });
  appFocused = now;
  appEnds();
}
/** More of them than there is room for: the end they go on past fades. */
function appEnds() {
  const host = nodeFor("apps"), over = host.scrollWidth - host.clientWidth;
  host.classList.toggle("more-left", over > 1 && host.scrollLeft > 1);
  host.classList.toggle("more-right", over > 1 && host.scrollLeft < over - 1);
}
nodeFor("apps").addEventListener("scroll", appEnds);
nodeFor("apps").addEventListener("wheel", (e) => {
  const host = e.currentTarget;
  if (host.scrollWidth <= host.clientWidth + 1) return;
  e.preventDefault();
  // Two fingers either way, or a wheel, which has only up and down; one that counts in lines, by an icon each.
  host.scrollLeft += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 30 : 1);
  // Its windows' pictures hang under where it was.
  clearTimeout(appSoon);
  if (appSeen && bridge) { appSeen = false; bridge.appPreview("", 0, 0, 0); }
}, { passive: false });
new ResizeObserver(appEnds).observe(nodeFor("apps"));
nodeFor("apps").addEventListener("pointerleave", () => { appSeen = false; });

// ------------------------------------------------------------ carried along the bar

let dragging = null;  // { node, host, x, moved }
/** The open between two pills that takes an item for a pill of its own: narrower, it is only the way from one to the next. */
const OPEN = 32;
addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || e.ctrlKey || !bridge) return;
  const pill = e.target.closest(".pill");
  if (!pill) return;
  const node = [...pill.children].find((c) => c.contains(e.target));
  if (!node || !BarLayout.known(node.id)) return;
  // The applications scroll in their own place.
  const host = node.id === "apps" && node.scrollWidth > node.clientWidth + 1 ? node : document.body.dataset.shape === "pills" ? pill : pill.closest("[data-region]");
  // One whose items do not all fit scrolls: a finger's slide is the engine's own scrolling (pan-x), and a
  // mouse's quick drag scrolls it here. Held a moment first, a drag carries the item to a new place instead.
  const scrolls = host.scrollWidth > host.clientWidth + 1;
  if (scrolls && e.pointerType === "touch") return;
  dragging = { node, host, x: e.clientX, moved: false, pointer: e.pointerId, at: Date.now(), scrolls, start: host.scrollLeft };
});
addEventListener("pointermove", (e) => {
  const d = dragging;
  if (!d) return;
  if (d.mode === "scroll") { d.host.scrollLeft = d.start - (e.clientX - d.x); return; }
  if (!d.moved) {
    if (Math.abs(e.clientX - d.x) < 6) return;
    d.moved = true;
    // The applications, with more than fit, are only ever scrolled by it; their item is moved in Settings, Bar.
    if (d.scrolls && (d.host.id === "apps" || Date.now() - d.at < 350)) {
      d.mode = "scroll";
      try { d.host.setPointerCapture(d.pointer); } catch { /* fine */ }
      return;
    }
    d.node.classList.add("bar-dragging");
    document.body.classList.add("bar-drag-on");
    try { d.node.setPointerCapture(d.pointer); } catch { /* fine */ }
    if (state.popup) bridge.file();
  }
  carry(d.node, e.clientX);
});
/** The item to where the pointer is, at once, as it is carried. */
function carry(node, x) {
  const over = (el) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right; };
  const among = (items, into) => {
    const others = items.filter((c) => c !== node && seen(c));
    const before = others.find((c) => { const r = c.getBoundingClientRect(); return x < r.left + r.width / 2; });
    if (before) { if (node.nextElementSibling !== before) before.before(node); }
    else if (others.length ? others.at(-1).nextElementSibling !== node : into && node.parentElement !== into) { if (others.length) others.at(-1).after(node); else into.append(node); }
  };
  if (document.body.dataset.shape !== "pills") {
    const host = regions().find(over);
    if (host) among([...host.querySelectorAll(".pill > *")], host.querySelector(".pill") || host.appendChild(newPill()));
    return;
  }
  const pills = [...document.querySelectorAll(".pill")].filter((p) => p.getBoundingClientRect().width > 0);
  const on = pills.find(over);
  if (on) { among([...on.children], on); markPills(); return; }
  const next = pills.find((p) => p.getBoundingClientRect().left > x), prev = pills.filter((p) => p.getBoundingClientRect().right < x).at(-1);
  const left = prev ? prev.getBoundingClientRect().right : 0, right = next ? next.getBoundingClientRect().left : innerWidth;
  if (right - left < OPEN || (!prev && !next)) return;
  const near = !next || (prev && x - left < right - x) ? prev : next;
  const own = node.parentElement, alone = [...own.children].every((c) => c === node || !seen(c));
  if (alone && (near === own || (near === prev ? prev.nextElementSibling : next.previousElementSibling) === own)) return;
  const pill = newPill();
  pill.append(node);
  if (near === prev) prev.after(pill); else next.before(pill);
  markPills();
}
const dropped = () => {
  const d = dragging;
  dragging = null;
  if (!d || !d.moved) return;
  // The press was a scroll or a drag, not the item's click.
  const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
  addEventListener("click", swallow, true);
  setTimeout(() => removeEventListener("click", swallow, true), 0);
  if (d.mode === "scroll") return;
  d.node.classList.remove("bar-dragging");
  document.body.classList.remove("bar-drag-on");
  markPills();
  bridge.barPills(JSON.stringify(standing()));
};
addEventListener("pointerup", dropped);
addEventListener("pointercancel", dropped);

// A right-click on anything on the bar: its menu (bar.py, item_menu). The tray's icons have their applications' own.
/** The item of a pill nearest `x`: a press on a pill's empty space (one that fills the bar has much) is that item's. */
function nearestItem(pill, x) {
  const off = (n) => { const r = n.getBoundingClientRect(); return Math.max(r.left - x, x - r.right, 0); };
  const items = pill ? [...pill.children].filter((c) => seen(c) && c.getBoundingClientRect().width > 0 && (c.id === "clock" || BAR_ITEMS.includes(c.id) || MENU_TOO.includes(c.id))) : [];
  const best = items.sort((a, b) => off(a) - off(b))[0];
  return best ? best.id : "";
}
addEventListener("contextmenu", (e) => {
  if (!bridge || e.target.closest(".tray-item:not(.tray-fold)")) return;
  const hit = e.target.closest("[id]");
  // A percentage is its item's: the menu is the item's, with the percentage in it.
  const part = { "net-n": "net", "vol-n": "vol", "bat-n": "bat", "bright-n": "bright" };
  // The date, the time and what is on now, where the date is, are one thing, with one menu.
  const item = e.target.closest("#slot, #time") || e.target.id === "clock" ? "clock" : (hit && [hit.id, hit.parentElement && hit.parentElement.id].map((id) => part[id] || id).find((id) => BAR_ITEMS.includes(id) || MENU_TOO.includes(id)))
    || ((state.look || {}).shape === "pills" ? nearestItem(e.target.closest(".pill"), e.clientX) : "");
  // Nowhere in particular (between the items): the bar's own menu — hide it for now, autohide, its settings.
  if (!item) {
    e.preventDefault();
    bridge.itemMenu("", e.clientX);
    return;
  }
  e.preventDefault();
  const r = $(item).getBoundingClientRect();
  // Under the item; under the pointer in the applications, which are long.
  bridge.itemMenu(item, item === "apps" ? e.clientX : r.left + r.width / 2);
});

// A press anywhere else on the bar puts an open popup away.
addEventListener("pointerdown", (e) => {
  if (!bridge || !state.popup) return;
  if (e.target.closest("#where, #clock, #vol, #power, #bell, #clipboard, #shot, #bat, #net, #bt, #ask, #new, #morgan, #people, #files, #tasks, #theme, #canvas, #writing, #settings, .tray-item, .lib")) return;
  bridge.file();
}, true);

Surface.connect({ onState, onMachine }).then((b) => {
  bridge = b;
  if (b.flash) b.flash.connect(flashWhere);
  // Readings of this computer (barinfo.py), every few seconds while one is on the bar.
  // From an item's menu (bar.py): out into a pill of its own, or into the one beside it.
  b.regroup.connect((item, how) => {
    const id = item === "day" || item === "time" ? "clock" : item, node = nodeFor(id), now = standing();
    const pills = [...document.querySelectorAll(".pill")].filter((p) => p.getBoundingClientRect().width > 0);
    const at = pills.indexOf(node.closest(".pill")), next = pills[at + (how === "left" ? -1 : 1)];
    const by = next && [...next.children].filter((c) => seen(c) && BarLayout.known(c.id)).at(how === "left" ? -1 : 0);
    if (how !== "own" && !by) return;
    const moved = BarLayout.move(now, [id], how === "own" ? { pillBy: id, side: "after" } : { by: by.id, side: how === "left" ? "after" : "before" });
    if (moved !== now) bridge.barPills(JSON.stringify(moved));
  });
  b.apps.connect((text) => drawApps(JSON.parse(text)));
  b.appsNow((text) => drawApps(JSON.parse(text)));
  b.info.connect((text) => { info = { ...info, ...JSON.parse(text) }; drawLibrary(); });
  b.tray.connect((text) => drawTray(JSON.parse(text)));
  b.trayItems((text) => drawTray(JSON.parse(text)));
});

// A long press on a touchscreen is a right-click and then, as the finger lifts, a click: only the right-click is meant.
// Where the keyboard's button is, told to the process whenever it may have moved: panels, drawers and the dim lie
// over the bar while they are out, and a press on it there is known by this (keyboard.py, `pressed_on_button`).
let oskSaid = "";
function tellOsk() {
  const b = $("osk");
  let r = null;
  const q = b && !b.hidden && b.getBoundingClientRect();
  if (q && q.width) { r = [q.left, q.top, q.width, q.height].map((n) => Math.round(n)); }
  const said = JSON.stringify(r);
  if (said !== oskSaid && bridge && bridge.oskPlace) { oskSaid = said; bridge.oskPlace(said); }
}
addEventListener("resize", () => requestAnimationFrame(tellOsk));
addEventListener("scroll", () => requestAnimationFrame(tellOsk), true);
setInterval(tellOsk, 2000);
// Kept from taking the keys: the field being typed into keeps them, and the keyboard types there.
$("osk").addEventListener("pointerdown", (e) => e.preventDefault());
$("osk").addEventListener("click", () => { if (bridge && bridge.keyboardToggle) bridge.keyboardToggle(); });

let rotateHeld = 0;
$("rotate").addEventListener("pointerdown", () => { rotateHeld = Date.now(); });
$("rotate").addEventListener("click", () => {
  const long = rotateHeld && Date.now() - rotateHeld > 450;
  rotateHeld = 0;
  if (!long && bridge) bridge.rotate();
});

