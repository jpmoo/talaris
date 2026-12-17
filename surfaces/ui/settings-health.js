// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Health. Loaded after settings.js, as one of its sections (settings.html).
//
// A tracker's day (a Fitbit Air, or anything that syncs to Google Health), read through the Google Health API by the
// core (fitness.ts) for the bar's Health item. Your own Google client — its id and secret, typed here and kept in the
// login keyring by the core, never in a file and never shown back — then signing in, in your browser, on Google's own
// page. And what the bar's item shows.

"use strict";

const Health = (() => {
  const msg = (t, err) => { $("hl-msg").textContent = t || ""; $("hl-msg").className = err ? "note err" : "note"; };
  let polling = null;

  // Who the ranges are for (fitness.ts healthProfile): kept sealed by the core, carried to the other machines.
  let profile = {};
  async function loadProfile() {
    try { profile = await core("GET", "/health/profile") || {}; } catch { profile = {}; }
    $("hl-born").value = profile.birthYear || "";
    seg("hl-sex", [["", "Unsaid"], ["female", "Female"], ["male", "Male"]], profile.sex || "", (sex) => saveProfile({ sex: sex || undefined }));
  }
  async function saveProfile(change) {
    try { profile = await core("PUT", "/health/profile", { ...profile, ...change }); msg("Kept"); } catch (e) { msg(e.message || String(e), true); }
    loadProfile();
  }
  $("hl-born").addEventListener("change", () => {
    const v = $("hl-born").value.trim();
    saveProfile({ birthYear: v ? Number(v) : undefined });
  });

  async function load() {
    drawShows();
    loadProfile();
    let s;
    try { s = await core("GET", "/health/status"); } catch (e) { msg(e.message || String(e), true); return; }
    $("hl-id").value = s.clientId || "";
    $("hl-secret").value = "";
    $("hl-secret").placeholder = s.client ? "Kept — type to replace" : "Client secret";
    $("hl-state").textContent = s.connected ? (s.at ? `Signed in · last read ${new Date(s.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Signed in")
      : s.signingIn ? "Waiting for Google…" : s.client ? "Not signed in" : "Type your Google client first";
    $("hl-sign").textContent = s.connected ? "Sign out" : "Sign in…";
    $("hl-sign").className = s.connected ? "t-btn danger" : "t-btn primary";
    $("hl-sign").disabled = !s.client;
    // What Google would not give, measure by measure: for putting it right, not alarming.
    const problems = Object.entries(s.problems || {});
    $("hl-problems").replaceChildren(...problems.map(([what, why]) => el("div", { class: "note" }, `${what}: ${why}`)));
    msg(s.error || "", Boolean(s.error));
    if (!s.signingIn && polling) { clearInterval(polling); polling = null; }
  }

  function drawShows() {
    if (!shared.cfg) return;
    const now = (shared.cfg.health || {}).shows || "steps";
    seg("hl-shows", [["steps", "Steps"], ["sleep", "Sleep"], ["heart", "Heart rate"], ["icon", "Icon only"]], now, (shows) => save({ health: { shows } }));
  }

  $("hl-save").addEventListener("click", async () => {
    const clientId = $("hl-id").value.trim(), secret = $("hl-secret").value.trim();
    try {
      await core("PUT", "/health/client", { clientId, ...(secret ? { clientSecret: secret } : {}) });
      msg(clientId ? "Kept in the keyring" : "Taken away");
    } catch (e) { msg(e.message || String(e), true); }
    load();
  });

  $("hl-sign").addEventListener("click", async () => {
    try {
      const s = await core("GET", "/health/status");
      if (s.connected) { await core("DELETE", "/health/sign-in"); msg("Signed out"); load(); return; }
      const { url } = await core("POST", "/health/sign-in");
      // Google's own page, in your browser: it comes back to the core on 127.0.0.1, and this page sees it.
      shared.bridge.openUrl(url);
      msg("Finish signing in in your browser");
      if (polling) clearInterval(polling);
      polling = setInterval(load, 2000);
      setTimeout(() => { if (polling) { clearInterval(polling); polling = null; } }, 10 * 60_000);
      load();
    } catch (e) { msg(e.message || String(e), true); }
  });

  return { load, drawShows };
})();
