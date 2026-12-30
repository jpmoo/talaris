// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Morgan's Musings, in the browser (docs/MUSINGS.md): the page you have settled on, read and handed to Talaris with no
// press. Only the tab in front of the window in front; only after `wait` seconds there, which Talaris says, and only
// while it says to; again every two minutes it stays in front, if its words have changed. A look away of under a
// minute does not start the count over. An email is read again here every few seconds as it is written, so that it is
// whole when it is sent; that it was sent is told with it. The same for Firefox and Chrome: what they do differently is given to `make`.

"use strict";

const Settle = (() => {
  const AGAIN_S = 2 * 60, AWAY_MS = 60_000, WRITING_S = 10, GONE_MS = [1500, 3500];

  /** Which page a tab shows: its address, but for the place in it. Gmail and its like say which message after the #. */
  function pageOf(url) {
    try {
      const u = new URL(url);
      // Being written, it is the same one before and after Gmail saves it, which changes its address.
      return u.hostname === "mail.google.com" ? url.replace(/([?&]compose=).*$/, "$1") : u.href.slice(0, u.href.length - u.hash.length);
    } catch { return url || ""; }
  }
  /** A list of mail, no message open or being written: not read by itself. */
  function onlyMail(url) {
    try {
      const u = new URL(url);
      return u.hostname === "mail.google.com" && !/[?&]compose=\w/.test(u.hash) && !/\/[A-Za-z0-9_-]{16,}$/.test(u.hash.split("?")[0]);
    } catch { return false; }
  }
  /** A page an email of its own is being written on, by its key. */
  const writingAt = (key) => /[?&]compose=$/.test(key);

  /**
   * `front()`: the tab in front of a window with the keyboard, or null. `may(tab)`: whether it may be read at all.
   * `read(tab)`: `{title, text, writing, mailed}` or `{refused}`. `send(page)`: to Talaris.
   */
  function make({ front, may, read, send, now = Date.now, later = setTimeout, never = clearTimeout }) {
    let wait = 0, timer = null, at = null; // at: {key, spent, since} (since null: looked away from), and `left`, when
    let sent = { key: "", text: "" }; // and `at`, when
    let mail = null; // the email being written, as last read: {id, key, title, url, text}
    const stop = () => { if (timer !== null) never(timer); timer = null; };

    function arm(seconds) {
      stop();
      const mine = at;
      timer = later(() => { timer = null; if (mine === at) arrived().catch(() => {}); }, seconds * 1000);
    }
    async function arrived() {
      const tab = await front();
      if (!wait || !tab || !at || pageOf(tab.url) !== at.key) return look();
      const mine = at, got = await read(tab).catch(() => null);
      // Gone elsewhere, or turned off, while it was read.
      if (mine !== at || !wait) return;
      const text = got && !got.refused ? String(got.text || "").slice(0, 20_000) : "";
      const letter = writingAt(mine.key), title = got && (got.title || tab.title) || "";
      if (letter && text && got.writing) mail = { id: tab.id, key: mine.key, title, url: tab.url, text };
      if (text && (sent.key !== mine.key || (sent.text !== text && (!letter || now() - sent.at >= AGAIN_S * 1000)))) {
        sent = { key: mine.key, text, at: now() };
        const told = Promise.resolve(send({ title, url: tab.url, text, ...(got.writing ? { writing: true } : {}) })).catch(() => {});
        // What comes of it may be a while: an email is read on meanwhile.
        if (!letter) await told;
      }
      if (mine === at) arm(letter ? WRITING_S : AGAIN_S);
    }
    /** The email is no longer being written: sent, if Gmail says so; put away or thrown out, nothing. */
    async function gone(it) {
      for (const ms of GONE_MS) {
        await new Promise((r) => later(r, ms));
        const tab = wait ? await front().catch(() => null) : null;
        if (!tab || tab.id !== it.id) return;
        const got = await read(tab).catch(() => null);
        if (got && got.mailed) return void await Promise.resolve(send({ title: it.title, url: it.url, text: it.text, sent: true })).catch(() => {});
      }
    }
    /** Something changed: a tab, a window, an address. */
    async function look() {
      const tab = wait ? await front().catch(() => null) : null;
      const key = tab && !onlyMail(tab.url) && may(tab) ? pageOf(tab.url) : "";
      if (mail && tab && tab.id === mail.id && key !== mail.key) {
        const it = mail;
        mail = null;
        if (/^https:\/\/mail\.google\.com\//.test(tab.url) && may(tab)) gone(it).catch(() => {});
      }
      if (at && at.key === key && at.since !== null) return;
      stop();
      if (!key) {
        if (at && at.since !== null) Object.assign(at, { spent: at.spent + now() - at.since, since: null, left: now() });
        return;
      }
      if (at && at.key === key && now() - at.left < AWAY_MS) at = { key, spent: at.spent, since: now() };
      else at = { key, spent: 0, since: now() };
      arm(Math.max(1, wait - at.spent / 1000));
    }
    return {
      look: () => look().catch(() => {}),
      /** How long is settled, in seconds; 0 for not reading. */
      told(seconds) {
        const next = Number(seconds) > 0 ? Number(seconds) : 0;
        if (next === wait) return;
        wait = next;
        stop();
        at = null;
        if (!wait) { sent = { key: "", text: "" }; mail = null; }
        look().catch(() => {});
      },
    };
  }
  return { make, pageOf, onlyMail };
})();
