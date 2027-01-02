// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Notifications, the clipboard, activity and location. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`System`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const System = (() => {
  // ---------------------------------------------------------------- notifications
  //
  // How they pop up, and from whom. Every application that has sent one is in
  // `seen`; those in `muted` are kept and listed under the bell, not popped up.
  const nt = () => shared.cfg.notifications || {};
  // A desktop id (org.gnome.Calendar) by its last part, the whole id under it.
  const appName = (key) => (key.includes(".") ? key.split(".").pop() : key);
  function drawNotifications() {
    const n = nt();
    const on = n.enabled !== false;
    $("nt-on").classList.toggle("on", on);
    $("nt-off-note").hidden = on;
    seg("nt-motion", [["slide", "Slide"], ["pop", "Pop"], ["fade", "Fade"], ["draw", "Draw"]], n.animation || "slide", (animation) => save({ notifications: { animation } }));
    $("nt-display").classList.toggle("on", n.snoozeOnDisplay !== false);
    $("nt-share").classList.toggle("on", n.snoozeOnShare !== false);
    $("nt-shadow").classList.toggle("on", n.shadow !== false);
    slider("nt-op", n.opacity ?? 100, (v) => `${v}%`, (opacity) => save({ notifications: { opacity } }));
    seg("nt-outline", [["line", "Line"], ["accent", "Accent"], ["none", "None"]], n.outline || "line", (outline) => save({ notifications: { outline } }));
    slider("nt-secs", n.seconds ?? 6, (v) => `${v} s`, (seconds) => save({ notifications: { seconds } }));
    needs(["nt-display", "nt-share", "nt-motion", "nt-shadow", "nt-op", "nt-outline", "nt-secs"], on);
    const muted = new Set(n.muted || []);
    const apps = [...new Set(n.seen || [])].sort((a, b) => appName(a).localeCompare(appName(b), undefined, { sensitivity: "base" }) || a.localeCompare(b));
    $("nt-apps").replaceChildren(...(apps.length ? apps.map((key) => {
      const sw = el("button", { class: "switch" + (muted.has(key) ? "" : " on"), title: "Shown" });
      sw.addEventListener("click", () => {
        const now = new Set(nt().muted || []);
        if (now.has(key)) now.delete(key); else now.add(key);
        save({ notifications: { muted: [...now] } });
      });
      const name = el("span", { class: "name" }, appName(key), ...(appName(key) !== key ? [el("small", {}, key)] : []));
      // Off the list, and its mute with it (an application gone, or a test's sender): it comes back if it sends again.
      const x = xBtn("Remove from the list");
      x.addEventListener("click", () => save({ notifications: {
        seen: (nt().seen || []).filter((k) => k !== key), muted: (nt().muted || []).filter((k) => k !== key) } }));
      return el("div", { class: "row" }, name, el("span", { class: "what" }, el("small", { class: "note", style: "margin:0" }, "Shown"), sw, x));
    }) : [Kit.empty("None yet: an application appears here once it sends one")]));
  }
  $("nt-on").addEventListener("click", () => save({ notifications: { enabled: nt().enabled === false } }));
  $("nt-display").addEventListener("click", () => save({ notifications: { snoozeOnDisplay: nt().snoozeOnDisplay === false } }));
  $("nt-share").addEventListener("click", () => save({ notifications: { snoozeOnShare: nt().snoozeOnShare === false } }));
  $("nt-shadow").addEventListener("click", () => save({ notifications: { shadow: nt().shadow === false } }));
  // The process sends it (notify-send), once the bridge has the slot for it.
  $("nt-test").addEventListener("click", () => shared.bridge && shared.bridge.testNotification && shared.bridge.testNotification());
  // ---------------------------------------------------------------- clipboard
  const cb = () => shared.cfg.clipboard || {};
  function drawClipboard() {
    const on = cb().enabled !== false;
    $("cb-on").classList.toggle("on", on);
    $("cb-off-note").hidden = on;
    slider("cb-keep", cb().keep ?? 50, (v) => `${v}`, (keep) => save({ clipboard: { keep } }));
    $("cb-share").classList.toggle("on", on && cb().share === true);
    $("cb-share").disabled = !on;
    // Codes from texts: through the BlueBubbles app here (bluebubbles.py), which must be signed in.
    $("cb-codes").classList.toggle("on", cb().codes === true);
    $("cb-codes-note").textContent = shared.blueBubbles ? "Through BlueBubbles" : "Needs the BlueBubbles app, signed in";
    $("cb-codes-note").classList.toggle("err", !shared.blueBubbles && cb().codes === true);
  }
  $("cb-on").addEventListener("click", () => save({ clipboard: { enabled: cb().enabled === false } }));
  $("cb-share").addEventListener("click", () => save({ clipboard: { share: cb().share !== true } }));
  $("cb-codes").addEventListener("click", () => save({ clipboard: { codes: cb().codes !== true } }));
  // ---------------------------------------------------------------- activity
  //
  // What is done through Talaris, kept for suggestions (activity.py). Every
  // choice is the person's; nothing is kept until the switch is on.
  const ac = () => ({ enabled: false, grain: "actions", keep: 90, suggest: "morgan", share: "summary", ...(shared.cfg.activity || {}) });
  const GRAIN_NOTE = {
    actions: "What you do through Talaris: windows opened, closed, sent; projects gone to; the dock and the launcher.",
    focus: "That, and which application has your attention, and for how long: its name and project, not what is in it.",
    titles: "That, and windows' titles. Titles can hold an email's subject, a document's name, a meeting's.",
  };
  const SHARE_NOTE = {
    summary: "Morgan reads a summary (counts, habits, times), made here; the record itself stays on this machine.",
    raw: "Morgan reads the record itself. It goes to where Morgan runs, and stays there.",
    local: "Morgan reads none of it. Suggestions come from Talaris's own rules.",
  };
  function drawActivity() {
    const a = ac();
    $("ac-on").classList.toggle("on", a.enabled);
    $("ac-off-note").hidden = a.enabled;
    seg("ac-grain", [["actions", "Actions"], ["focus", "+ Focus"], ["titles", "+ Titles"]], a.grain, (grain) => save({ activity: { grain } }));
    $("ac-grain-note").textContent = GRAIN_NOTE[a.grain];
    seg("ac-keep", [[30, "30 days"], [90, "90 days"], [365, "A year"]], Number(a.keep), (keep) => save({ activity: { keep: Number(keep) } }));
    // Without Morgan, suggestions come as notifications or when asked; nothing is Morgan's to read.
    const suggestIn = shared.morganHere ? a.suggest : a.suggest === "morgan" ? "notify" : a.suggest;
    seg("ac-suggest", [...(shared.morganHere ? [["morgan", "In Morgan"]] : []), ["notify", "Notifications"], ["asked", "Only when asked"]], suggestIn, (suggest) => save({ activity: { suggest } }));
    $("ac-share").closest(".row").hidden = !shared.morganHere;
    $("ac-share-note").hidden = !shared.morganHere;
    seg("ac-share", [["summary", "A summary"], ["raw", "Everything"], ["local", "Nothing"]], a.share, (share) => save({ activity: { share } }));
    $("ac-share-note").textContent = SHARE_NOTE[a.share];
    needs(["ac-grain", "ac-keep", "ac-suggest", "ac-share"], a.enabled);
    const mu = shared.cfg.musings || {};
    $("mu-on").classList.toggle("on", mu.enabled === true);
    $("mu-docs").classList.toggle("on", mu.documents === true);
    for (const k of KINDS) $(`mu-${k}`).classList.toggle("on", mu[k] !== false);
    $("mu-pictures").classList.toggle("on", mu.pictures === true);
    needs(["mu-docs", "mu-never", ...KINDS.map((k) => `mu-${k}`)], mu.enabled === true);
    needs(["mu-words"], mu.enabled === true && mu.documents === true);
    if (document.activeElement !== $("mu-words")) $("mu-words").value = (mu.keywords || []).join("\n");
    needs(["mu-pictures"], mu.enabled === true && mu.documents === true);
    needs(["mu-apps"], mu.enabled === true && mu.documents === true && mu.pictures === true);
    if (document.activeElement !== $("mu-apps")) $("mu-apps").value = (mu.pictureApps || []).join(", ");
    if (document.activeElement !== $("mu-never")) $("mu-never").value = (mu.never || []).join(", ");
    if (shared.bridge && shared.bridge.activityRead) shared.bridge.activityRead();
  }
  /** What else is noticed, each by its own switch (config.py, `musings`): on unless turned off. */
  const KINDS = ["finished", "promises", "earlier", "belongs", "meetings", "coming", "day", "gut"];
  function showActivity(text) {
    const got = JSON.parse(text);
    $("ac-count").textContent = got.total ? `${got.total} things, since ${Kit.day(got.from)}` : "Nothing yet";
    const clear = el("button", { class: "t-btn danger" }, "Clear it");
    Kit.twice(clear, { key: "ac-clear", ask: "Clear it all?", act: () => shared.bridge.activityClear() });
    $("ac-clear-at").replaceChildren(...(got.total ? [clear] : []));
    $("ac-found").replaceChildren(...(got.suggestions.length ? got.suggestions.map((x) => el("div", { class: "row" },
      el("span", { class: "name" }, x.text),
      el("span", { class: "what" },
        el("button", { class: "t-btn small primary", onclick: () => shared.bridge.activityDo(x.key) }, "Do it"),
        el("button", { class: "t-btn small", onclick: () => shared.bridge.activityDismiss(x.key) }, "Not for me"))))
      : [Kit.empty(ac().enabled ? "None yet" : "Turned off")]));
  }
  $("mu-on").addEventListener("click", () => save({ musings: { enabled: (shared.cfg.musings || {}).enabled !== true } }));
  $("mu-docs").addEventListener("click", () => save({ musings: { documents: (shared.cfg.musings || {}).documents !== true } }));
  for (const k of KINDS) $(`mu-${k}`).addEventListener("click", () => save({ musings: { [k]: (shared.cfg.musings || {})[k] === false } }));
  $("mu-pictures").addEventListener("click", () => save({ musings: { pictures: (shared.cfg.musings || {}).pictures !== true } }));
  $("mu-words").addEventListener("change", () => save({ musings: { keywords: $("mu-words").value.split("\n").map((l) => l.trim().slice(0, 200)).filter((l) => /^[^:]+:.*\S/.test(l)) } }));
  $("mu-apps").addEventListener("change", () => save({ musings: { pictureApps: $("mu-apps").value.split(",").map((a) => a.trim()).filter(Boolean) } }));
  $("mu-never").addEventListener("change", () => save({ musings: { never: $("mu-never").value.split(/[\s,]+/).filter(Boolean) } }));
  $("ac-on").addEventListener("click", () => save({ activity: { enabled: !ac().enabled } }));
  // ---------------------------------------------------------------- location
  //
  // Where you are, and each use of it (location.py): nothing until it is on. `shared.where` is what the
  // surfaces say of it — GeoClue's agent, the last fix, the zone, the apps that asked — told with the state.
  const lc = () => ({ on: false, apps: {}, weather: true, units: "auto", hoursAhead: 12, zone: true, sunTheme: false, nightLight: false, warmth: 4000, morgan: false, ...(shared.cfg.location || {}) });
  function drawLocation() {
    const l = lc();
    const w = shared.where || {};
    $("lc-on").classList.toggle("on", l.on);
    const ago = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 2 ? "just now" : m < 90 ? `${m} min ago` : `${Math.round(m / 60)} hours ago`; };
    $("lc-status").textContent = !l.on ? "Off: nothing knows where you are"
      : !w.fix ? "Looking…"
      : w.fix.hand ? `Set by hand: ${w.fix.name}`
      : w.fix.known ? `${w.fix.name}, by its Wi-Fi`
      // Not Wi-Fi: the internet address, which places your provider — maybe nowhere near.
      : w.fix.coarse ? `Found ${ago(w.fix.at)}, roughly, from your internet address`
      : `Found ${ago(w.fix.at)}, to about ${Math.max(1, Math.round(w.fix.accuracy / 1000))} km`;
    // Found, or a place chosen: by hand, a town or an address looked up (Open-Meteo, told only what is typed).
    $("lc-by-row").hidden = !l.on;
    seg("lc-by", [["auto", "Automatic"], ["hand", "By hand"]], l.by || "auto", (by) => {
      if (by === "auto") save({ location: { by } });
      else { byHand = true; drawLocation(); $("lc-find").focus(); }
    });
    $("lc-by-note").textContent = l.by === "hand" && l.place ? l.place.name
      : w.ignoring ? "Not looking while on this Wi-Fi: your last place stands"
      : w.fix && w.fix.coarse ? (w.network ? "A guess from your internet address: say where this Wi-Fi is, below, to be sure here" : "A guess from your internet address")
      : "Your Wi-Fi's place where you've named it; elsewhere, found";
    $("lc-find-row").hidden = !(l.on && (byHand || pinning || l.by === "hand"));
    // Places known by their Wi-Fi (location.py): on one, Talaris takes you to be there, exactly; named here, once.
    const automatic = l.on && (l.by || "auto") === "auto";
    $("lc-net-row").hidden = !(automatic && w.network);
    $("lc-net-note").textContent = w.network ? (w.ignoring ? `${w.network}: ignored` : w.here ? `${w.network}: ${w.here}` : `${w.network}: not named yet`) : "";
    $("lc-net-act").replaceChildren(...(w.ignoring
      ? [el("button", { class: "t-btn", onclick: () => shared.bridge && shared.bridge.locationIgnore(w.network, false) }, "Stop ignoring")]
      : [w.here
        ? el("button", { class: "t-btn", onclick: () => { const i = (w.places || []).findIndex((p) => p.ssid === w.network && p.name === w.here); if (i >= 0 && shared.bridge) shared.bridge.locationUnpin(i); } }, "Forget")
        : el("button", { class: "t-btn", title: "Say where this network is: here, Talaris will take you to be there", onclick: () => { pinning = true; drawLocation(); $("lc-find").focus(); } }, "Set where this is…"),
        el("button", { class: "t-btn", title: "A network on the move, like a plane's: on it, Talaris keeps your last place, time zone and all", onclick: () => shared.bridge && shared.bridge.locationIgnore(w.network, true) }, "Ignore")]));
    const others = (w.places || []).map((p, i) => ({ ...p, i })).filter((p) => !(p.ssid === w.network && p.name === w.here));
    $("lc-places").replaceChildren(...(automatic && others.length ? [el("h3", {}, "Known places"), ...others.map((p) => el("div", { class: "row" },
      el("span", { class: "name" }, p.name, el("small", {}, p.ssid)),
      el("span", { class: "what" }, el("button", { class: "t-btn", onclick: () => shared.bridge && shared.bridge.locationUnpin(p.i) }, "Forget"))))] : []),
      ...(automatic && (w.ignored || []).some((x) => x !== w.network) ? [el("h3", {}, "Ignored Wi-Fi"), ...w.ignored.filter((x) => x !== w.network).map((x) => el("div", { class: "row" },
        el("span", { class: "name" }, x), el("span", { class: "what" }, el("button", { class: "t-btn", onclick: () => shared.bridge && shared.bridge.locationIgnore(x, false) }, "Stop ignoring"))))] : []));
    // Set up once, and gone for good: what it wrote is there (location.py, setUp), whatever GeoClue last said.
    $("lc-setup").hidden = !l.on || w.setUp !== false;
    for (const [id, key] of [["lc-weather", "weather"], ["lc-zone", "zone"], ["lc-sun", "sunTheme"], ["lc-night", "nightLight"], ["lc-morgan", "morgan"]]) {
      $(id).classList.toggle("on", !!l[key]);
    }
    seg("lc-units", [["auto", "Auto"], ["c", "°C"], ["f", "°F"]], l.units, (units) => save({ location: { units } }));
    $("lc-zone-now").textContent = w.zone ? `Now ${w.zone.replace(/_/g, " ")}` : "";
    drawMap(l.on && w.fix);
    slider("lc-hours", l.hoursAhead, (v) => `${v}`, (hoursAhead) => save({ location: { hoursAhead } }));
    slider("lc-warmth", l.warmth, (v) => `${v}K`, (warmth) => save({ location: { warmth: Number(warmth) } }));
    $("lc-morgan-row").hidden = !shared.morganHere;
    needs(["lc-weather", "lc-hours", "lc-zone", "lc-sun", "lc-night", "lc-morgan"], l.on);
    // Each app that asked: allowed or not, changed here, or forgotten (it asks again next time).
    const apps = w.apps || [];
    $("lc-apps").replaceChildren(...(apps.length ? apps.map((a) => el("div", { class: "row" },
      el("span", { class: "name" }, a.name, a.name !== a.id ? el("small", {}, a.id) : null),
      el("span", { class: "what" },
        segOf([["allow", "Allowed"], ["deny", "Not allowed"]], a.how, (how) => shared.bridge && shared.bridge.locationApp(a.id, how)),
        el("button", { class: "t-btn", title: "It asks again next time", onclick: () => shared.bridge && shared.bridge.locationApp(a.id, "") }, "Forget"))))
      : [Kit.empty(l.on ? "No app has asked yet" : "Off")]));
  }
  $("lc-setup-go").addEventListener("click", () => shared.bridge && shared.bridge.locationSetUp && shared.bridge.locationSetUp());
  // Setting where you are by hand: a name typed, places found (settings.py, locationFind), one chosen.
  let byHand = false, pinning = false, findTimer = null;
  $("lc-find").addEventListener("input", () => {
    clearTimeout(findTimer);
    const q = $("lc-find").value.trim();
    findTimer = setTimeout(() => { if (q.length >= 2 && shared.bridge && shared.bridge.locationFind) shared.bridge.locationFind(q); else $("lc-found").replaceChildren(); }, 350);
  });
  function showFound(text) {
    const places = JSON.parse(text);
    $("lc-found").replaceChildren(...(places.length ? places.map((p) => el("button", { class: "t-btn small", title: `${p.lat}, ${p.lon}`,
      onclick: () => {
        $("lc-find").value = ""; $("lc-found").replaceChildren();
        // Naming this network's place, or setting where you are by hand.
        if (pinning) { pinning = false; if (shared.bridge && shared.bridge.locationPin) shared.bridge.locationPin(JSON.stringify(p)); return; }
        byHand = false; save({ location: { by: "hand", place: { ...p, at: Math.round(Date.now() / 1000) } } });
      } }, p.name))
      : [el("small", {}, "Nothing by that name")]));
  }

  // The map: drawn here, from outlines that come with Talaris (map-lines.js, loaded the first time) — nothing asked
  // of any map service. Wide enough to see the region; the circle is how sure the fix is.
  let mapLines = null;
  function drawMap(fix) {
    const host = $("lc-map");
    host.hidden = !fix;
    if (!fix) return;
    if (!mapLines) {
      if (!window.MAP_LINES) {
        if (!document.getElementById("map-lines")) document.head.append(el("script", { id: "map-lines", src: "map-lines.js", onload: () => drawLocation() }));
        return;
      }
      // Delta-encoded hundredths of a degree, decoded once: [[lon, lat], ...] a line.
      mapLines = window.MAP_LINES.map((f) => { const pts = [[f[0] / 100, f[1] / 100]]; for (let i = 2; i < f.length; i += 2) pts.push([pts[pts.length - 1][0] + f[i] / 100, pts[pts.length - 1][1] + f[i + 1] / 100]); return pts; });
    }
    const sure = Math.max(1, fix.accuracy / 1000);  // km
    // Degrees of latitude, top to middle: the region round you — no closer than the outlines (about 5 km) stay smooth.
    const half = Math.min(25, Math.max(3, (sure / 111) * 6));
    const w = host.clientWidth || 520, h = 190, cos = Math.cos(fix.lat * Math.PI / 180) || 1;
    const halfLon = half * (w / h) / cos;
    const x = (lon) => ((lon - fix.lon) / halfLon + 1) * w / 2, y = (lat) => (1 - (lat - fix.lat) / half) * h / 2;
    const near = (p) => Math.abs(p[0] - fix.lon) < halfLon * 1.5 && Math.abs(p[1] - fix.lat) < half * 1.5;
    const d = mapLines.filter((pts) => pts.some(near)).map((pts) => "M" + pts.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("L")).join("");
    // A degree apart near; five, wider.
    const step = half < 4 ? 1 : 5;
    const grid = [];
    for (let la = Math.ceil((fix.lat - half) / step) * step; la <= fix.lat + half; la += step) grid.push(`M0,${y(la).toFixed(1)}H${w}`);
    for (let lo = Math.ceil((fix.lon - halfLon) / step) * step; lo <= fix.lon + halfLon; lo += step) grid.push(`M${x(lo).toFixed(1)},0V${h}`);
    const r = Math.max(5, (sure / 111) / half * h / 2);
    const deg = (v, pos, neg) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? pos : neg}`;
    host.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Where you are">`
      + `<path class="grid" d="${grid.join("")}"/><path class="land" d="${d}"/>`
      + `<circle class="sure" cx="${w / 2}" cy="${h / 2}" r="${r.toFixed(1)}"/><circle class="here" cx="${w / 2}" cy="${h / 2}" r="3"/>`
      + `<text class="tick" x="8" y="${h - 8}">${fix.hand || fix.known ? `${fix.name.split(",")[0]} · ` : ""}${deg(fix.lat, "N", "S")} ${deg(fix.lon, "E", "W")}${fix.hand || fix.known ? "" : fix.coarse ? " · roughly" : ` · within about ${Math.round(sure)} km`}</text></svg>`;
  }
  for (const [id, key] of [["lc-on", "on"], ["lc-weather", "weather"], ["lc-zone", "zone"], ["lc-sun", "sunTheme"], ["lc-night", "nightLight"], ["lc-morgan", "morgan"]]) {
    $(id).addEventListener("click", () => save({ location: { [key]: !lc()[key] } }));
  }

  return { drawNotifications, drawClipboard, drawActivity, drawLocation, showActivity, showFound };
})();
