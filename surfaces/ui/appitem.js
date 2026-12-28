// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// An application's (or a pinned document's) icon and its windows' dots, as the dock (dock.js) and the bar's open
// applications (bar.js) both draw it. What a press does is each page's.

"use strict";

const AppItem = (() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  /** Into the button `b`: its icon — its initial, where there is none — and a document's badge at the corner. */
  function face(b, app) {
    const img = el("img");
    img.alt = "";
    img.draggable = false;
    img.src = `talaris-ui://icon/?n=${encodeURIComponent(app.icon)}`;
    // No icon anywhere: the application's initial, so it is still a thing to press.
    img.addEventListener("error", () => img.replaceWith(el("span", "letter", (app.name[0] || "?").toUpperCase())));
    b.replaceChildren(img);
    // A document wears its application's icon, with its page's own at the corner — or a sheet of paper.
    if (app.doc) {
      const badge = el("span", "badge");
      if (app.doc.badge) {
        const fav = el("img");
        fav.alt = "";
        fav.draggable = false;
        fav.src = `talaris-ui://docicon/?n=${encodeURIComponent(app.doc.badge)}`;
        fav.addEventListener("error", () => { fav.remove(); badge.classList.add("sheet"); });
        badge.append(fav);
      } else badge.classList.add(app.doc.kind === "url" ? "link" : "sheet");
      b.append(badge);
    }
    b.append(el("span", "dots"));
  }

  /** How it stands, over the face it has: hidden, another project's, and a dot per window, three at most, the focused one's its own. */
  function marks(b, app) {
    b.classList.toggle("doc", !!app.doc);
    b.classList.toggle("missing", !!(app.doc && app.doc.missing));
    // Every window hidden: the item stays, dimmed, until shown again.
    b.classList.toggle("hidden", app.windows.length > 0 && app.windows.every((w) => w.hidden));
    // Another project's (pinned only there, or not pinned and open only there): dimmer still, so what is here stands out.
    b.classList.toggle("away", app.place === "elsewhere");
    b.querySelector(".dots").replaceChildren(...app.windows.slice(0, 3).map((w) => el("i", w.focused ? "on" : "")));
  }

  /** Its name and where it is pinned; a document, what it opens in too. None for one with pictures of its windows, which say it (dockpreview.html). */
  const tip = (app) => (app.doc ? `${app.name} — ${app.appName || "opens by default"}${app.doc.missing ? " (not found)" : ""} — ${app.said}`
    : app.windows.length ? "" : `${app.name} — ${app.said}`);

  /** The items by section (dock.py, SECTIONS), those with any, in order: a rule goes between. */
  const sections = (apps) => apps.reduce((all, app) => {
    if (all.length && all.at(-1)[0].place === app.place) all.at(-1).push(app); else all.push([app]);
    return all;
  }, []);

  return { face, marks, tip, sections };
})();
