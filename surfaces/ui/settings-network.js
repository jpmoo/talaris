// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Wi-Fi and Bluetooth. Loaded after settings.js, as one of its sections (settings.html); they share the page's names
// — `$`, `bridge`, `cfg`, `save`, `say`, `seg` — as one file did before (spaghetti audit, 2026-12-14).

"use strict";

// ---------------------------------------------------------------- Wi-Fi and Bluetooth
//
// The same readings and changes as the bar's panels (machine.py), at more
// length: every saved network, in range or not, with whether it is joined by
// itself; every device of yours, with whether it may reconnect by itself.
const bars = (s) => (s == null ? "" : s > 70 ? "Strong" : s > 45 ? "Good" : s > 20 ? "Weak" : "Faint");
let wifiNow = null, btNow = null;
// A first press asks; a second, within a few seconds, does it — as everything is asked (kit.js).
// The small × that takes one thing off (controls.css .x-btn).
function xBtn(title) {
  const b = el("button", { class: "x-btn", title });
  b.innerHTML = Icons.close();
  return b;
}
function twiceBtn(label, ask, act) {
  return Kit.twice(el("button", { class: "t-btn danger" }, label), { ask, act });
}
function working(id, text) { $(id).textContent = text; $(id).className = "note"; }
function netRow(name, meta, cls, ...controls) {
  return el("div", { class: `row net ${cls || ""}` }, el("span", { class: "name" }, name, el("small", {}, meta)), el("span", { class: "what" }, ...controls));
}
function wifiSend(request, msg) { working("wifi-msg", msg); bridge.network(JSON.stringify(request)); }
function btSend(request, msg) { working("bt-msg", msg); bridge.bluetooth(JSON.stringify(request)); }

// The one network whose form is open below its row — a sign-in, a hidden network, a saved one's details — kept
// across redraws by its key.
let wifiOpen = "";
const wifiToggle = (key) => { wifiOpen = wifiOpen === key ? "" : key; drawWifi(wifiNow); };
const field = (attrs) => el("input", { class: "field", ...attrs });
const formRow = (name, ...controls) => el("div", { class: "row" }, el("span", { class: "name" }, name), el("span", { class: "what" }, ...controls));
const wifiForm = (...rows) => el("div", { class: "net-form" }, ...rows);
// 802.1X: the outer method and the inner one the password goes in (machine.py, EAP).
const EAP_CHOICES = [["peap", "PEAP"], ["ttls-pap", "TTLS · PAP"], ["ttls-mschapv2", "TTLS · MSCHAPv2"]];

/** A school's or workplace's network: a username and password, and how they are sent. */
function signInForm(ssid) {
  let method = "peap";
  const how = el("span", { class: "seg" });
  const drawHow = () => how.replaceChildren(...EAP_CHOICES.map(([v, label]) =>
    el("button", { class: v === method ? "on" : "", onclick: () => { method = v; drawHow(); } }, label)));
  drawHow();
  const user = field({ placeholder: "Username" });
  const pw = field({ type: "password", placeholder: "Password" });
  const join = () => user.value && wifiSend({ verb: "enterprise", ssid, method, username: user.value, password: pw.value }, `Signing in to ${ssid}…`);
  pw.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  setTimeout(() => user.focus(), 0);
  return wifiForm(formRow("Sign-in", how), formRow("Username", user), formRow("Password", pw),
    formRow("", el("button", { class: "t-btn", onclick: join }, "Join")),
    el("p", { class: "note" }, "PEAP is the usual one; ask whoever runs the network if it does not take."));
}

/** A network that does not say its name: joined by it. */
function hiddenForm() {
  const name = field({ placeholder: "Network name" });
  const pw = field({ type: "password", placeholder: "None if open" });
  const join = () => name.value && wifiSend({ verb: "hidden", ssid: name.value, password: pw.value }, `Joining ${name.value}…`);
  pw.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  setTimeout(() => name.focus(), 0);
  return wifiForm(formRow("Name", name), formRow("Password", pw), formRow("", el("button", { class: "t-btn", onclick: join }, "Join")));
}

/** A saved network's addressing: automatic or its own, and DNS servers of your choosing. */
function detailsForm(s) {
  const box = wifiForm(el("p", { class: "note" }, "Reading…"));
  bridge.wifiAddressing(s.uuid, (text) => {
    const a = JSON.parse(text || "{}");
    if (!a || a.manual === undefined) { box.replaceChildren(el("p", { class: "note err" }, "Could not read this network's settings.")); return; }
    let manual = a.manual;
    const how = el("span", { class: "seg" });
    const address = field({ value: a.address || "", placeholder: "192.168.1.50/24" });
    const gateway = field({ value: a.gateway || "", placeholder: "192.168.1.1" });
    const dns = field({ value: a.dns || "", placeholder: "The network's own" });
    const own = [formRow("Address", address), formRow("Gateway", gateway)];
    const drawHow = () => {
      how.replaceChildren(...[[false, "Automatic"], [true, "Manual"]].map(([v, label]) =>
        el("button", { class: v === manual ? "on" : "", onclick: () => { manual = v; drawHow(); } }, label)));
      for (const r of own) r.hidden = !manual;
    };
    drawHow();
    const save = () => wifiSend({ verb: "addressing", uuid: s.uuid, manual, address: address.value, gateway: gateway.value, dns: dns.value }, `Saving ${s.name}…`);
    box.replaceChildren(formRow("Address", how), ...own, formRow("DNS servers", dns),
      formRow("", el("button", { class: "t-btn", onclick: save }, "Save")),
      el("p", { class: "note" }, "DNS servers, separated by commas, replace the network's own; leave it empty to use those."));
  });
  return box;
}

function drawWifi(w) {
  wifiNow = w;
  $("wifi-on").classList.toggle("on", !!w.on);
  needs(["wifi-rescan"], !!w.on);
  if (!w.on) {
    $("wifi-saved").replaceChildren(el("p", { class: "note" }, "Wi-Fi is off."));
    $("wifi-near").replaceChildren();
    return;
  }
  $("wifi-saved").replaceChildren(...(w.saved || []).map((s) => {
    const auto = el("button", { class: "switch" + (s.autoconnect ? " on" : ""), title: "Join by itself when in range" });
    auto.addEventListener("click", () => wifiSend({ verb: "auto", uuid: s.uuid, on: !s.autoconnect }, s.autoconnect ? `${s.name} will wait to be joined` : `${s.name} will be joined by itself`));
    const meta = s.active ? "Connected" : s.inRange ? `In range · ${bars(s.signal)}` : "Not in range";
    const act = s.active
      ? el("button", { class: "t-btn", onclick: () => wifiSend({ verb: "leave", ssid: s.name }, `Leaving ${s.name}…`) }, "Disconnect")
      : s.inRange ? el("button", { class: "t-btn", onclick: () => wifiSend({ verb: "join", ssid: s.name, known: true }, `Joining ${s.name}…`) }, "Connect") : "";
    const key = `saved:${s.uuid}`;
    const row = netRow(s.name, meta, s.active ? "current" : s.inRange ? "" : "dim-row", el("small", { class: "note", style: "margin:0" }, "Auto"), auto, act,
      el("button", { class: "t-btn" + (wifiOpen === key ? " on" : ""), onclick: () => wifiToggle(key) }, "Details"),
      twiceBtn("Forget", "Forget it?", () => wifiSend({ verb: "forget", uuid: s.uuid, ssid: s.name }, `Forgetting ${s.name}…`)));
    return wifiOpen === key ? el("div", {}, row, detailsForm(s)) : row;
  }));
  if (!(w.saved || []).length) $("wifi-saved").replaceChildren(Kit.empty("None saved"));
  const fresh = (w.networks || []).filter((n) => !n.known);
  $("wifi-near").replaceChildren(...fresh.map((n) => {
    const meta = `${bars(n.signal)}${n.secure ? " · Secured" : " · Open"}`;
    if (n.enterprise) {
      const key = `sign-in:${n.ssid}`;
      const row = netRow(n.ssid, meta + " · needs a sign-in", "", el("button", { class: "t-btn" + (wifiOpen === key ? " on" : ""), onclick: () => wifiToggle(key) }, "Sign in"));
      return wifiOpen === key ? el("div", {}, row, signInForm(n.ssid)) : row;
    }
    if (!n.secure) return netRow(n.ssid, meta, "", el("button", { class: "t-btn", onclick: () => wifiSend({ verb: "join", ssid: n.ssid }, `Joining ${n.ssid}…`) }, "Join"));
    const pw = el("input", { type: "password", placeholder: "Password", class: "field" });
    const join = () => pw.value && wifiSend({ verb: "join", ssid: n.ssid, password: pw.value }, `Joining ${n.ssid}…`);
    pw.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
    return netRow(n.ssid, meta, "", pw, el("button", { class: "t-btn", onclick: join }, "Join"));
  }));
  if (!fresh.length) $("wifi-near").replaceChildren(Kit.empty("Nothing new in range"));
  const hidden = netRow("A hidden network", "One that does not show its name", "",
    el("button", { class: "t-btn" + (wifiOpen === "hidden" ? " on" : ""), onclick: () => wifiToggle("hidden") }, "Join…"));
  $("wifi-near").append(hidden, ...(wifiOpen === "hidden" ? [hiddenForm()] : []));
}

function drawBt(b) {
  btNow = b;
  if (!b.present) { $("bt-mine").replaceChildren(el("p", { class: "note" }, "No Bluetooth here.")); return; }
  $("bt-on").classList.toggle("on", !!b.on);
  $("bt-visible").classList.toggle("on", !!b.visible);
  $("bt-alias").textContent = b.alias ? `As ${b.alias}, for a few minutes` : "For a few minutes";
  needs(["bt-visible", "bt-scan"], !!b.on);
  if (!b.on) { $("bt-mine").replaceChildren(el("p", { class: "note" }, "Bluetooth is off.")); $("bt-near").replaceChildren(); return; }
  $("bt-mine").replaceChildren(...(b.paired || []).map((d) => {
    const trust = el("button", { class: "switch" + (d.trusted ? " on" : ""), title: "Reconnect by itself" });
    trust.addEventListener("click", () => btSend({ verb: d.trusted ? "untrust" : "trust", mac: d.mac }, d.trusted ? `${d.name} will wait to be connected` : `${d.name} will reconnect by itself`));
    const meta = (d.connected ? "Connected" : "Not connected") + (d.battery != null ? ` · ${d.battery}%` : "");
    const act = d.connected
      ? el("button", { class: "t-btn", onclick: () => btSend({ verb: "disconnect", mac: d.mac }, `Disconnecting ${d.name}…`) }, "Disconnect")
      : el("button", { class: "t-btn", onclick: () => btSend({ verb: "connect", mac: d.mac }, `Connecting ${d.name}…`) }, "Connect");
    return netRow(d.name, meta, d.connected ? "current" : "", el("small", { class: "note", style: "margin:0" }, "Auto"), trust, act,
      twiceBtn("Forget", "Forget it?", () => btSend({ verb: "forget", mac: d.mac }, `Forgetting ${d.name}…`)));
  }));
  if (!(b.paired || []).length) $("bt-mine").replaceChildren(Kit.empty("None paired"));
  $("bt-near").replaceChildren(...(b.nearby || []).map((d) =>
    netRow(d.name, d.mac, "", el("button", { class: "t-btn", onclick: () => btSend({ verb: "pair", mac: d.mac, name: d.name }, `Pairing with ${d.name}…`) }, "Pair"))));
  if (!(b.nearby || []).length) $("bt-near").replaceChildren(el("p", { class: "note" }, "Nothing found yet. Put the device in pairing mode, then look."));
}

function onRadio(p) {
  const id = p.kind === "network" ? "wifi-msg" : "bt-msg";
  $(id).textContent = p.error || "";
  $(id).className = p.error ? "note err" : "note";
  if (p.kind === "network") drawWifi(p.state); else drawBt(p.state);
}
$("wifi-on").addEventListener("click", () => wifiSend({ verb: "power", on: !(wifiNow && wifiNow.on) }, "…"));
$("wifi-rescan").addEventListener("click", () => { working("wifi-msg", "Looking…"); bridge.panelRead("network", true); });
$("bt-on").addEventListener("click", () => btSend({ verb: "power", on: !(btNow && btNow.on) }, "…"));
$("bt-visible").addEventListener("click", () => btSend({ verb: "visible", on: !(btNow && btNow.visible) }, ""));
$("bt-scan").addEventListener("click", () => { working("bt-msg", "Looking for devices…"); bridge.panelRead("bluetooth", true); });
