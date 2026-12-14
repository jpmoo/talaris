// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Power — idle times, the lid, following the light, the battery's charging. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Power`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Power = (() => {
  // Which set of idle times is on show; the page opens on the one in use.
  let powerProfile = "ac";

  // Charging is the battery's own, not hypridle's: it works whether or not
  // Talaris manages power, once the udev rule lets it write.
  function chargingRows() {
    shared.bridge.charging((text) => {
      const ch = JSON.parse(text);
      const rows = ["charge-mode", "charge-start", "charge-stop"];
      if (!ch.present) { $("charge-note").textContent = "No battery."; needs(rows, false); return; }
      $("charge-level").textContent = `Now ${ch.level}%`;
      $("charge-note").textContent = ch.writable ? "" :
        "To change these, install the rule once: sudo cp systemd/90-talaris-battery.rules /etc/udev/rules.d/ && sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=power_supply";
      const setCh = (change) => shared.bridge.setCharging(JSON.stringify({ mode: ch.mode, start: ch.start, stop: ch.stop, ...change }), (error) => {
        if (error) say(error, true); else say("Saved");
        chargingRows();
      });
      seg("charge-mode", ch.modes.map((m) => [m, m]), ch.mode, (mode) => setCh({ mode }));
      slider("charge-start", ch.start ?? 75, (v) => `${v}%`, (start) => setCh({ start }));
      slider("charge-stop", ch.stop ?? 90, (v) => `${v}%`, (stop) => setCh({ stop }));
      needs(["charge-mode"], ch.writable);
      needs(["charge-start", "charge-stop"], ch.writable && ch.mode === "Custom");
      for (const id of ["charge-start", "charge-stop"]) $(id).disabled = !(ch.writable && ch.mode === "Custom");
    });
  }

  // Two idle managers fight; say so, and what to take out.
  function powerNote() {
    chargingRows();
    shared.bridge.power((text) => {
      const st = JSON.parse(text);
      $("power-now").textContent = st.plugged ? "Plugged in now" : "On battery now";
      // Following the light: only where there is a light sensor and a backlight (autobright.py).
      const ab = st.autoBright || {};
      $("auto-bright-row").hidden = !ab.available;
      // Dimming for a bright screen is part of following the light: shown only while that is on.
      $("auto-content-row").hidden = !ab.available || shared.cfg.power.autoBright === false;
      // Its severity, while it is on.
      $("auto-dim-row").hidden = $("auto-content-row").hidden || !shared.cfg.power.autoBrightContent;
      // What it does, and what your own changes have made of it: kept that much brighter or dimmer than the room calls for.
      if (ab.available) $("auto-bright-note").textContent = ab.lean
        ? `Brighter in a bright room, dimmer in a dim one. Kept ${Math.abs(ab.lean)} points ${ab.lean > 0 ? "brighter" : "dimmer"}, as you set it`
        : "Brighter in a bright room, dimmer in a dim one. Change it yourself and it stays that much brighter or dimmer";
      const n = $("power-note");
      if (st.managed && st.others.length) {
        n.textContent = `Another hypridle is running too (${st.others.length}), and screens would lock and turn off twice. Remove "exec-once = hypridle" from hyprland.conf and turn off the hypridle service: systemctl --user disable --now hypridle`;
      } else if (st.managed) {
        n.textContent = "Talaris's hypridle is running with these settings.";
      } else {
        n.textContent = st.others.length ? "Your own hypridle setup is running; Talaris is leaving it alone." : "";
      }
    });
  }

  /** Power's part of the page, drawn with the rest (draw()): minutes on the page, seconds in the settings; 0 is never. */
  function drawPower() {
    const pw = shared.cfg.power;
    const mins = (v) => (Number(v) === 0 ? "Never" : `${v} min`);
    $("power-on").classList.toggle("on", !!pw.managed);
    $("auto-bright").classList.toggle("on", pw.autoBright !== false);
    $("auto-content").classList.toggle("on", !!pw.autoBrightContent);
    slider("auto-dim", pw.autoBrightDim ?? 35, (v) => `${v}% dimmer`, (v) => save({ power: { autoBrightDim: v } }));
    // What counts as in use (power.py, ACTIVE): each switch its own, the rest kept as they are.
    const active = { listening: false, meeting: true, sharing: true, ...(pw.active || {}) };
    for (const k of ["listening", "meeting", "sharing"]) $(`active-${k}`).classList.toggle("on", !!active[k]);
    // One set of times on show at a time — plugged in or on battery — each saved whole.
    seg("power-profile", [["ac", "Plugged in"], ["battery", "On battery"]], powerProfile, (which) => { powerProfile = which; draw(); });
    const tm = pw[powerProfile] || {};
    const setTime = (key) => (v) => save({ power: { [powerProfile]: { ...tm, [key]: v * 60 } } });
    slider("power-display", Math.round((tm.display || 0) / 60), mins, setTime("display"));
    slider("power-dim", Math.round((tm.dim || 0) / 60), mins, setTime("dim"));
    slider("power-dimto", pw.dimTo, (v) => `${v}%`, (v) => save({ power: { dimTo: v } }));
    slider("power-lock", Math.round((tm.lock || 0) / 60), mins, setTime("lock"));
    slider("power-off", Math.round((tm.screenOff || 0) / 60), mins, setTime("screenOff"));
    slider("power-suspend", Math.round((tm.suspend || 0) / 60), mins, setTime("suspend"));
    const LID = [["suspend", "Suspend"], ["lock", "Lock"], ["screen-off", "Screen off"], ["nothing", "Nothing"]];
    const lid = pw.lid || {};
    for (const which of ["ac", "battery", "docked"]) {
      seg(`lid-${which}`, LID, lid[which] || (which === "docked" ? "nothing" : "suspend"), (v) => save({ power: { lid: { ...lid, [which]: v } } }));
    }
    for (const id of ["power-display", "power-dim", "power-dimto", "power-lock", "power-off", "power-suspend"]) $(id).disabled = !pw.managed;
    if (shared.bridge && $("power").classList.contains("on")) powerNote();
    needs(["power-profile", "power-dim", "power-lock", "power-off", "power-suspend", "lid-ac", "lid-battery", "lid-docked"], !!pw.managed);
    needs(["power-dimto"], !!pw.managed && (pw.ac?.dim > 0 || pw.battery?.dim > 0));
  }

  /** The Power page shown: it opens on the set of times in use, plugged in or on battery. */
  function showPower() {
    shared.bridge.power((text) => { powerProfile = JSON.parse(text).plugged ? "ac" : "battery"; draw(); });
    powerNote();
  }

  $("power-on").addEventListener("click", () => save({ power: { managed: !shared.cfg.power.managed } }));
  $("auto-bright").addEventListener("click", () => save({ power: { autoBright: shared.cfg.power.autoBright === false } }));
  $("auto-content").addEventListener("click", () => save({ power: { autoBrightContent: !shared.cfg.power.autoBrightContent } }));
  for (const k of ["listening", "meeting", "sharing"]) {
    $(`active-${k}`).addEventListener("click", () => {
      const active = { listening: false, meeting: true, sharing: true, ...(shared.cfg.power.active || {}) };
      save({ power: { active: { ...active, [k]: !active[k] } } });
    });
  }

  return { drawPower, showPower };
})();
