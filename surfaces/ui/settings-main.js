// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Moving between pages, coming and going, and the connection to the process — loaded last, so every section is there when the first state arrives. Loaded after settings.js and every section (settings.html), in a closure of its own;
// it and save() alone write `shared`, from the connection, the state and the settings kept.

"use strict";

(() => {
  // A window of it (overlay.py, `to_window`): the same page, which stays while you work in another window.
  const WINDOW = new URLSearchParams(location.search).has("window");
  if (WINDOW) document.documentElement.dataset.window = "1";
  $("grow").innerHTML = WINDOW ? Icons.shrink() : Icons.grow();
  $("grow").title = WINDOW ? "Back to a panel" : "Open as a window — it stays while you use other windows";
  $("grow").addEventListener("click", () => shared.bridge && shared.bridge.grow());
  // The page it was on, carried between the panel and the window (overlay.py, `_carry`).
  let goTo = "";
  window.talarisPlace = () => currentPage();
  window.talarisGoTo = (page) => { if (typeof page !== "string" || !page) return; if (shared.cfg) show(page); else goTo = page; };
  for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => show(b.dataset.page));
  $("done").addEventListener("click", () => shared.bridge && shared.bridge.file());
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && shared.bridge && !(e.target.closest && e.target.closest("select"))) shared.bridge.file();
  });
  // A press beside the panel, in the room left for its shadow, is a press off it: put away, as a press on the dim is.
  addEventListener("pointerdown", (e) => {
    if (shared.bridge && !e.target.closest("#win, .kit-pop, .kit-scrim")) shared.bridge.file();
  });
  for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, () => shared.bridge && shared.bridge.activity(), { capture: true, passive: true });

  // A page of Settings shown, and what it shows asked for.
  function show(page) {
    for (const b of document.querySelectorAll("nav button")) b.classList.toggle("on", b.dataset.page === page);
    for (const s of document.querySelectorAll("section")) s.classList.toggle("on", s.id === page);
    say("");
    if (page === "morgan") Morgan.loadMorgan();
    if (page === "accounts") { Accounts.drawAccounts(); Accounts.drawCalendars(); }
    if (page === "wifi") { working("wifi-msg", "Reading…"); shared.bridge.panelRead("network", false); }
    if (page === "bluetooth") { working("bt-msg", "Reading…"); shared.bridge.panelRead("bluetooth", false); }
    if (page === "power") Power.showPower();
    if (page === "health") Health.load();
    if (page === "data") Data.loadData();
    if (page === "modes-page") Data.drawDemo();
    if (page === "sync-page") Sync.loadSync();
    if (page === "plugins") Plugins.loadPlugins();
    if (page === "types") Plugins.loadTypes();
    if (page === "look") Wallpaper.showWallpaper();
    if (page === "updates-page") Software.loadUpdates();
    if (page === "apps-page") Software.loadSoftware();
    if (page === "keys") shared.bridge.keys((text) => $("keylist").replaceChildren(...JSON.parse(text).map((k) => el("tr", {}, el("td", {}, k.keys), el("td", {}, k.does)))));
  }

  function reload(page) {
    Picker.forgetAccent();
    shared.bridge.config((text) => { const c = JSON.parse(text); shared.cfg = c.config; shared.fonts = c.fonts; draw(); show(goTo || page); goTo = ""; });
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
      shown: () => shared.bridge && shared.bridge.drawn(),
      rules: (rule, rel, P) => { const n = document.querySelector("nav").getBoundingClientRect(); rule(rel(n.right, P.top), rel(n.right, P.bottom)); },
    };
  }
  function showMorgan() {
    const size = $("text-morgan");
    if (size) size.closest(".row").hidden = !shared.morganHere;
  }
  Surface.connect({
    onState: (s) => {
      const had = shared.morganHere;
      shared.morganHere = s.morganHere !== false;
      showMorgan();
      if (had !== shared.morganHere && $("morgan").classList.contains("on")) Morgan.loadMorgan();
      if (shared.canRotate !== !!s.canRotate) { shared.canRotate = !!s.canRotate; if (shared.cfg) draw(); }
      if (shared.canType !== !!s.canType) { shared.canType = !!s.canType; if (shared.cfg) draw(); }
      if (shared.canTurn !== !!s.canTurn) { shared.canTurn = !!s.canTurn; if (shared.cfg) draw(); }
      if (shared.appliancePin !== !!s.appliancePin) { shared.appliancePin = !!s.appliancePin; if (shared.cfg) draw(); }
      if (shared.canCarousel !== !!s.canCarousel) { shared.canCarousel = !!s.canCarousel; if (shared.cfg) draw(); }
      if (s.project && s.project.id !== shared.project.id) { shared.project = s.project; if (shared.cfg) draw(); }
      if (shared.blueBubbles !== !!s.blueBubbles) { shared.blueBubbles = !!s.blueBubbles; if (shared.cfg) System.drawClipboard(); }
      if (s.location && JSON.stringify(s.location) !== JSON.stringify(shared.where)) { shared.where = s.location; if (shared.cfg) System.drawLocation(); }
      if (s.motion) motionNow = { ...s.motion, viewport: s.viewport };
      // A window is up whenever it is shown: it has no coming and going of its own.
      if (WINDOW) s = { ...s, up: !!s.windowed };
      if (s.up && !wasUp && !WINDOW) Motion.arrive($("win"), how());
      // A page asked for (Settings, Bar from the bar's menu): gone to once for each asking, however often the state is said.
      const asked = s.pageAsked !== undefined && s.pageAsked !== pageAskedSeen;
      if (shared.bridge && s.up && (!wasUp || asked)) reload(asked && s.page ? s.page : wasUp ? currentPage() : "look");
      if (asked) pageAskedSeen = s.pageAsked;
      wasUp = !!s.up;
    },
  }).then((b) => {
    shared.bridge = b;
    // Going: played, then the process is told, and takes the surface away.
    b.leave.connect(() => {
      wasUp = false;
      const going = Motion.leave($("win"), how());
      if (going) going.onfinish = () => shared.bridge.left(); else shared.bridge.left();
    });
    b.displayPicked.connect((text) => {
      const r = JSON.parse(text);
      if (r.error) { say(r.error, true); return; }
      if (!r.changed) return;
      Display.displayPictured();
      shared.bridge.config((t) => { shared.cfg = JSON.parse(t).config; draw(); });
      say("Saved");
    });
    b.wallpaperChanged.connect(Wallpaper.wallpaperChanged);
    b.panel.connect((text) => Network.onRadio(JSON.parse(text)));
    b.accountsChanged.connect(() => { if ($("accounts").classList.contains("on")) Accounts.drawAccounts(); });
    b.morganReply.connect(Morgan.onMorganReply);
    b.morganHearing.connect(Morgan.onHearing);
    b.morganSeeing.connect(Morgan.onSeeing);
    b.coreReply.connect((text) => asked.reply(JSON.parse(text)));
    if (b.activityState) b.activityState.connect(System.showActivity);
    if (b.locationFound) b.locationFound.connect(System.showFound);
    if (b.softwareListed) b.softwareListed.connect(Software.softwareListed);
    if (b.softwarePlanned) b.softwarePlanned.connect(Software.softwarePlanned);
    if (b.softwareRemoved) b.softwareRemoved.connect(Software.softwareRemoved);
    b.picked.connect((text) => IO.onPicked(JSON.parse(text)));
    reload("look");
  });
})();
