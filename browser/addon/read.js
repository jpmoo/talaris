// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Run in the page in front, once, when Morgan is to be given it: its words, or why not. A page asking for a password or
// a card is refused here, whatever its address (plan.js, `kept`, refuses by address before this runs).

(() => {
  const seen = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  if ([...document.querySelectorAll('input[type="password"], input[autocomplete^="cc-"], input[autocomplete="one-time-code"]')].some(seen)) return { refused: "form" };
  const chosen = String(getSelection() || "").trim();
  const main = [...document.querySelectorAll("article, main, [role=main]")].map((e) => e.innerText || "").sort((a, b) => b.length - a.length)[0] || "";
  const all = document.body ? document.body.innerText : "";
  // The article alone where there is one worth the name; a page built otherwise, whole.
  return { title: document.title, url: location.href, text: (main.length > 600 ? main : all).replace(/\n{3,}/g, "\n\n").trim(), chosen };
})();
