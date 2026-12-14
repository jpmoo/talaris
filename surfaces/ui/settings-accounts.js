// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Accounts. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Accounts`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Accounts = (() => {
  // ---------------------------------------------------------------- accounts
  //
  // GNOME Online Accounts' (accounts.py): listed here, each one's calendar and
  // contacts on or off, removed; added in its own window, beside Settings.
  function drawAccounts() {
    shared.bridge.accounts((text) => {
      const a = JSON.parse(text);
      const msg = (t, err) => { $("acct-msg").textContent = t || ""; $("acct-msg").className = err ? "note err" : "note"; };
      $("acct-add").disabled = !a.canAdd;
      if (!a.canAdd) $("acct-add-note").textContent = "Needs gnome-online-accounts-gtk: sudo apt install gnome-online-accounts-gtk";
      const done = (err) => { msg(err, !!err); drawAccounts(); };
      $("acct-list").replaceChildren(...(a.accounts.length ? a.accounts.map((acc) => {
        const switches = Object.entries(acc.uses).map(([what, on]) => {
          const sw = el("button", { class: "switch" + (on ? " on" : ""), title: what === "calendar" ? "Calendar" : "Contacts" });
          sw.addEventListener("click", () => shared.bridge.accountSwitch(acc.path, what, !on, done));
          return [el("small", { class: "note", style: "margin:0" }, what === "calendar" ? "Calendar" : "Contacts"), sw];
        }).flat();
        const again = acc.attention ? el("button", { class: "t-btn", onclick: () => { msg("Signing in…"); shared.bridge.accountSignIn(acc.path, done); } }, "Sign in again") : "";
        return Network.netRow(acc.who || acc.provider, acc.attention ? `${acc.provider} · needs signing in again` : acc.provider, "", ...switches, again,
          twiceBtn("Remove", "Remove it?", () => shared.bridge.accountRemove(acc.path, done)));
      }) : [el("p", { class: "note" }, a.present ? "No accounts yet." : `Online Accounts is not running here${a.error ? ` (${a.error})` : ""}.`)]));
    });
  }
  $("acct-add").addEventListener("click", () => shared.bridge && shared.bridge.accountAdd());

  // The colors a calendar may wear, as Google's and Outlook's own run, and the accents.
  const CAL_COLORS = Palette.COLORS;
  function setColor(id, color) {
    shared.bridge.calendarColor(id, color);
    // Evolution writes it and says so; read the list again a moment after.
    setTimeout(drawCalendars, 500);
  }

  // Every calendar Evolution has — the accounts', this computer's, the
  // birthdays from contacts — by account, each shown in the calendar or not.
  function drawCalendars() {
    shared.bridge.calendars((text) => {
      const cals = JSON.parse(text);
      const hidden = new Set((shared.cfg.calendar || {}).hidden || []);
      const byAccount = {};
      for (const c of cals) (byAccount[c.account] ||= []).push(c);
      const rows = Object.entries(byAccount).flatMap(([account, list]) => [
        el("h3", { class: "account" }, account),
        ...list.map((c) => {
          const sw = el("button", { class: "switch" + (hidden.has(c.id) ? "" : " on"), title: "Shown in the calendar" });
          sw.addEventListener("click", () => {
            const now = new Set((shared.cfg.calendar || {}).hidden || []);
            if (now.has(c.id)) now.delete(c.id); else now.add(c.id);
            save({ calendar: { hidden: [...now] } });
          });
          // Its color, chosen from a palette or typed: kept in Evolution, so
          // the calendar and anything else reading these calendars agree.
          const swatch = el("button", { class: "cv-swatch", title: "Its color", style: `background:${c.color || "var(--accent)"}` });
          const palette = el("div", { class: "cal-palette", hidden: "" },
            ...CAL_COLORS.map((col) => el("button", { class: "cv-swatch" + (col === c.color ? " is-on" : ""), style: `background:${col}`, title: col,
              onclick: () => setColor(c.id, col) })),
            (() => {
              const hex = el("input", { type: "text", class: "hex", value: c.color || "", placeholder: "#rrggbb", spellcheck: "false" });
              hex.addEventListener("keydown", (e) => { if (e.key === "Enter" && /^#[0-9a-f]{6}$/i.test(hex.value.trim())) setColor(c.id, hex.value.trim().toLowerCase()); });
              return hex;
            })());
          swatch.addEventListener("click", () => { palette.hidden = !palette.hidden; });
          return el("div", {}, el("div", { class: "row" }, el("span", { class: "name" }, el("span", { style: "display:inline-flex;align-items:center;gap:8px" }, ...(c.plugin || c.own ? [] : [swatch]), c.name)), el("span", { class: "what" }, sw)), palette);
        }),
      ]);
      $("acct-cals").replaceChildren(...(rows.length ? rows : [Kit.empty("No calendars yet")]));
    });
  }

  return { drawCalendars, CAL_COLORS, drawAccounts };
})();
