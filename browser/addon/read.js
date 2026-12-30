// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Run in the page in front, once, when Morgan is to be given it: its words, or why not. A page asking for a password or
// a card is refused here, whatever its address (plan.js, `kept`, refuses by address before this runs).

(() => {
  const seen = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  if ([...document.querySelectorAll('input[type="password"], input[autocomplete^="cc-"], input[autocomplete="one-time-code"]')].some(seen)) return { refused: "form" };
  // Gmail: what is being written, where something is; else the message open (its [role=main], below).
  const writing = location.hostname === "mail.google.com" ? [...document.querySelectorAll('[role=textbox][contenteditable=true]')].filter(seen).pop() : null;
  // Gmail's own word that an email has just gone ("Message sent", with a way to see it): settle.js asks once one closes.
  const mailed = location.hostname === "mail.google.com" && ([...document.querySelectorAll("#link_vsm")].some(seen) || [...document.querySelectorAll("[role=alert]")].some((e) => /message sent/i.test(e.textContent)));
  if (writing) {
    const box = writing.closest("[role=dialog]") || document, subject = [...box.querySelectorAll("input[name=subjectbox]")].map((e) => e.value).find(Boolean) || "";
    const to = [...new Set([...box.querySelectorAll("[email], [data-hovercard-id]")].map((e) => e.getAttribute("name") || e.getAttribute("data-name") || e.getAttribute("email") || e.getAttribute("data-hovercard-id")))].slice(0, 5).join(", ");
    return { title: subject || "An email being written", url: location.href, text: `To: ${to}\nSubject: ${subject}\n\n${writing.innerText.trim()}`, chosen: String(getSelection() || "").trim(), writing: true, mailed };
  }
  const chosen = String(getSelection() || "").trim();
  const main = [...document.querySelectorAll("article, main, [role=main]")].map((e) => e.innerText || "").sort((a, b) => b.length - a.length)[0] || "";
  const all = document.body ? document.body.innerText : "";
  // The article alone where there is one worth the name; a page built otherwise, whole.
  return { title: document.title, url: location.href, text: (main.length > 600 ? main : all).replace(/\n{3,}/g, "\n\n").trim(), chosen, mailed };
})();
