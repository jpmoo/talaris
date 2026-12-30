// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The words of a Google document. Google draws them as a picture, so the page itself holds only its menus; but Google
// gives any document you can open as plain text, by its address and the sign-in you already have. Asked for as a page is
// read (background.js; browser/chrome/popup.js), and never otherwise. Not given where the owner has turned off downloads.

"use strict";

const Docs = (() => {
  /** Where Google gives this document as text; "" if the address is not one of its documents, slides or sheets. */
  function exportOf(address) {
    let u;
    try { u = new URL(address); } catch { return ""; }
    if (u.protocol !== "https:" || u.hostname !== "docs.google.com") return "";
    // Which of several signed-in accounts it is open in (/u/1/) is kept: another may not be able to open it.
    const m = u.pathname.match(/^\/((?:a\/[^/]+\/)?(document|presentation|spreadsheets)\/(?:u\/\d+\/)?d\/[\w-]{20,})(?:\/|$)/);
    if (!m) return "";
    const at = `https://docs.google.com/${m[1]}/export`;
    if (m[2] === "document") return `${at}?format=txt`;
    if (m[2] === "presentation") return `${at}/txt`;
    // The sheet in front, not the whole workbook.
    const sheet = (u.hash.match(/gid=(\d+)/) || u.search.match(/gid=(\d+)/) || [])[1];
    return `${at}?format=csv${sheet ? `&gid=${sheet}` : ""}`;
  }

  /** Its words, or null if Google does not give them (downloads turned off, signed out, no answer). */
  async function read(address, get = fetch) {
    const from = exportOf(address);
    if (!from) return null;
    try {
      const res = await get(from, { credentials: "include", signal: AbortSignal.timeout(15_000) });
      // Signed out, it answers with a page to sign in: words, but not the document's.
      if (!res.ok || !/^text\/(plain|csv)/i.test(res.headers.get("content-type") || "")) return null;
      return (await res.text()).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    } catch { return null; }
  }

  return { exportOf, read, NOT_GIVEN: "Google did not give this document's words" };
})();
