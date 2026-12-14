// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Moving between pages, coming and going, and the connection to the process — loaded last, so every section is there when the first state arrives. Loaded after settings.js, as one of its sections (settings.html); they share the page's names
// — `$`, `bridge`, `cfg`, `save`, `say`, `seg` — as one file did before (spaghetti audit, 2026-12-14).

"use strict";

for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => show(b.dataset.page));
$("done").addEventListener("click", () => bridge && bridge.file());
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && bridge && !(e.target.closest && e.target.closest("select"))) bridge.file();
});
// A press beside the panel, in the room left for its shadow, is a press off it: put away, as a press on the dim is.
addEventListener("pointerdown", (e) => {
  if (bridge && !e.target.closest("#win, .kit-pop, .kit-scrim")) bridge.file();
});
for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, () => bridge && bridge.activity(), { capture: true, passive: true });

// A page of Settings shown, and what it shows asked for.
function show(page) {
  for (const b of document.querySelectorAll("nav button")) b.classList.toggle("on", b.dataset.page === page);
  for (const s of document.querySelectorAll("section")) s.classList.toggle("on", s.id === page);
  say("");
  if (page === "morgan") loadMorgan();
  if (page === "accounts") { drawAccounts(); drawCalendars(); }
  if (page === "wifi") { working("wifi-msg", "Reading…"); bridge.panelRead("network", false); }
  if (page === "bluetooth") { working("bt-msg", "Reading…"); bridge.panelRead("bluetooth", false); }
  if (page === "power") showPower();
  if (page === "data") loadData();
  if (page === "sync-page") loadSync();
  if (page === "plugins") loadPlugins();
  if (page === "types") loadTypes();
  if (page === "look") showWallpaper();
  if (page === "updates-page") loadUpdates();
  if (page === "apps-page") loadSoftware();
  if (page === "keys") bridge.keys((text) => $("keylist").replaceChildren(...JSON.parse(text).map((k) => el("tr", {}, el("td", {}, k.keys), el("td", {}, k.does)))));
}

function reload(page) {
  forgetAccent();
  bridge.config((text) => { const c = JSON.parse(text); cfg = c.config; fonts = c.fonts; draw(); show(page); });
}

// Opening, or a page asked for, starts fresh; any other state — the theme
// just changed, say — leaves the page as it is.
let wasUp = false;
let pageAskedSeen;
const currentPage = () => (document.querySelector("nav button.on") || {}).dataset?.page || "look";
// How it comes and goes (motion.js): as windows do, from the top, the line
// beside the sections drawn too.
let motionNow = {};
function how() {
  return {
    kind: motionNow.motion, speed: motionNow.speed, edge: "top", flush: false, viewport: motionNow.viewport,
    // Drawn and arriving: the screen behind is dimmed with it (settings.py, pointer_back).
    shown: () => bridge && bridge.drawn(),
    rules: (rule, rel, P) => { const n = document.querySelector("nav").getBoundingClientRect(); rule(rel(n.right, P.top), rel(n.right, P.bottom)); },
  };
}
// Morgan installed on this machine (morgan.py, installed): every choice that is Morgan's shown only then. Its page
// is always there — without Morgan, to say where Morgan comes from.
let morganHere = true;
function showMorgan() {
  const size = $("text-morgan");
  if (size) size.closest(".row").hidden = !morganHere;
}
Surface.connect({
  onState: (s) => {
    const had = morganHere;
    morganHere = s.morganHere !== false;
    showMorgan();
    if (had !== morganHere && $("morgan").classList.contains("on")) loadMorgan();
    if (canRotate !== !!s.canRotate) { canRotate = !!s.canRotate; if (cfg) draw(); }
    if (canTurn !== !!s.canTurn) { canTurn = !!s.canTurn; if (cfg) draw(); }
    if (canCarousel !== !!s.canCarousel) { canCarousel = !!s.canCarousel; if (cfg) draw(); }
    if (s.project && s.project.id !== projectNow.id) { projectNow = s.project; if (cfg) draw(); }
    if (blueBubbles !== !!s.blueBubbles) { blueBubbles = !!s.blueBubbles; if (cfg) drawClipboard(); }
    if (s.location && JSON.stringify(s.location) !== JSON.stringify(whereNow)) { whereNow = s.location; if (cfg) drawLocation(); }
    if (s.motion) motionNow = { ...s.motion, viewport: s.viewport };
    if (s.up && !wasUp) Motion.arrive($("win"), how());
    // A page asked for (Settings, Bar from the bar's menu): gone to once for each asking, however often the state is said.
    const asked = s.pageAsked !== undefined && s.pageAsked !== pageAskedSeen;
    if (bridge && s.up && (!wasUp || asked)) reload(asked && s.page ? s.page : wasUp ? currentPage() : "look");
    if (asked) pageAskedSeen = s.pageAsked;
    wasUp = !!s.up;
  },
}).then((b) => {
  bridge = b;
  // Going: played, then the process is told, and takes the surface away.
  b.leave.connect(() => {
    wasUp = false;
    const going = Motion.leave($("win"), how());
    if (going) going.onfinish = () => bridge.left(); else bridge.left();
  });
  b.displayPicked.connect((text) => {
    const r = JSON.parse(text);
    if (r.error) { say(r.error, true); return; }
    if (!r.changed) return;
    displayPictured();
    bridge.config((t) => { cfg = JSON.parse(t).config; draw(); });
    say("Saved");
  });
  b.wallpaperChanged.connect(wallpaperChanged);
  b.panel.connect((text) => onRadio(JSON.parse(text)));
  b.accountsChanged.connect(() => { if ($("accounts").classList.contains("on")) drawAccounts(); });
  b.morganReply.connect(onMorganReply);
  b.coreReply.connect((text) => asked.reply(JSON.parse(text)));
  if (b.activityState) b.activityState.connect(showActivity);
  if (b.locationFound) b.locationFound.connect(showFound);
  if (b.softwareListed) b.softwareListed.connect(softwareListed);
  if (b.softwarePlanned) b.softwarePlanned.connect(softwarePlanned);
  if (b.softwareRemoved) b.softwareRemoved.connect(softwareRemoved);
  b.picked.connect((text) => onPicked(JSON.parse(text)));
  reload("look");
});
