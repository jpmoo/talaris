// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The Library: bringing files in — shortcuts, or moved in, and folders linked. Loaded after filespanel.js, as one of its parts (filespanel.html); they share the page's names
// — `$`, `api`, `bridge`, `project`, `rows`, `say`, `draw` — as one closure did before (spaghetti audit, 2026-12-14).

"use strict";

// ---------------------------------------------------------------- bringing in

/** Files from elsewhere: shortcuts (nothing moved), or moved in after saying what that would disturb. */
/**
 * A whole folder: what is in it said, then — asked — every file in it and its
 * folders linked into the project as shortcuts, read for search, and the
 * folder watched from then on for files new in it (the core's files.ts).
 */
async function linkFolder(path) {
  const to = project || surface.project;
  if (!to) { say("Choose a project on the left first: that is where they go", true); return; }
  let f;
  try { f = await api("GET", `/files/folder?path=${enc(path)}`); } catch (e) { failed(e); return; }
  const name = f.folder.split("/").pop();
  const sheet = $("sheet");
  const close = () => { sheet.hidden = true; sheet.replaceChildren(); };
  sheet.replaceChildren(el("div", { class: "sheet" },
    el("div", { class: "label" }, `Link ${name} into ${projectName(to)}`),
    el("p", {}, `${f.count}${f.most ? "+" : ""} file${f.count === 1 ? "" : "s"} in it and its folders${f.most ? ` (the first ${f.count})` : ""}, hidden ones aside, as shortcuts: each stays where it is, shows here, and is read for search. The folder is watched: a file put in it later is linked too, and a file changed is read again.`),
    el("div", { class: "acts" }, el("button", { class: "t-btn", onclick: close }, "Cancel"),
      el("button", { class: "t-btn primary", onclick: async () => {
        close();
        say(`Linking ${name}…`);
        try {
          const r = await api("POST", "/files/folder", { project: to, path: f.folder });
          say(`${r.made} linked from ${name}${r.skipped ? `; ${r.skipped} already here` : ""} — being read for search, and ${name} watched`);
        } catch (e) { failed(e); }
        load();
      } }, "Link and watch it"))));
  sheet.hidden = false;
}

// `shortcutAlready`: moving in what is a shortcut here now — so "Shortcuts instead" would only be Cancel.
async function bringIn(paths, how = "", into = null, folder = null, shortcutAlready = false) {
  const to = into || project || surface.project;
  if (!paths.length) return;
  if (!to) { say("Choose a project on the left first: that is where they go", true); return; }
  if (how === "shortcut") {
    let made = 0, skipped = 0, n = 0;
    for (const p of paths) {
      if (paths.length > 20 && ++n % 25 === 0) say(`Linking… ${n} of ${paths.length}`);
      try { await api("POST", "/files/shortcut", { project: to, path: p }); made++; } catch (e) { if (paths.length === 1) failed(e); else skipped++; }
    }
    // Read for search, in the background, as every file is: within a minute or so.
    if (made || skipped) say(`${made === 1 ? "A shortcut" : `${made} shortcuts`} in ${projectName(to)}${skipped ? `; ${skipped} already here or in its folder` : ""}${made ? " — being read for search" : ""}`);
    return load();
  }
  const sheet = $("sheet");
  const close = () => { sheet.hidden = true; sheet.replaceChildren(); };
  if (how !== "move") {
    // Asked first: a shortcut, which disturbs nothing, or moved in. A whole folder is linked, not moved.
    sheet.replaceChildren(el("div", { class: "sheet" },
      el("div", { class: "label" }, folder ? `Link ${paths.length}${folder.most ? "+" : ""} file${paths.length === 1 ? "" : "s"} from ${folder.folder} into ${projectName(to)}`
        : `Bring ${paths.length === 1 ? paths[0].split("/").pop() : `${paths.length} files`} into ${projectName(to)}`),
      el("p", {}, folder ? `Everything in it and its folders${folder.most ? ` (the first ${paths.length})` : ""}, hidden ones aside, as shortcuts: each stays where it is, shows here, and is read for search.`
        : "A shortcut leaves the file where it is and shows it here. Moving it puts the file itself in the project's folder."),
      el("div", { class: "acts" }, el("button", { class: "t-btn", onclick: close }, "Cancel"),
        folder ? null : el("button", { class: "t-btn", onclick: () => bringIn(paths, "move", to) }, "Move in…"),
        el("button", { class: "t-btn primary", onclick: () => { close(); bringIn(paths, "shortcut", to); } }, "Make shortcuts"))));
    sheet.hidden = false;
    return;
  }
  // Moving: each file checked, and every warning said before anything moves.
  const checks = [];
  for (const p of paths) {
    try { checks.push({ path: p, ...(await api("POST", "/files/bring-in/check", { project: to, path: p })) }); }
    catch (e) { checks.push({ path: p, error: e.message }); }
  }
  const ok = checks.filter((c) => !c.error);
  sheet.replaceChildren(el("div", { class: "sheet" },
    el("div", { class: "label" }, `Move into ${projectName(to)}?`),
    ...checks.map((c) => el("div", { class: "file" },
      el("div", { class: "fn" }, c.error ? c.path.split("/").pop() : c.name),
      el("div", { class: "from" }, `from ${c.path.replace(/^\/home\/[^/]+/, "~")}`),
      c.error ? el("ul", {}, el("li", {}, c.error))
        : c.warnings.length ? el("ul", {}, ...c.warnings.map((w) => el("li", {}, w.text))) : el("ul", { class: "fine" }, el("li", {}, "Nothing else is disturbed.")))),
    el("div", { class: "acts" }, el("button", { class: "t-btn", onclick: close }, "Cancel"),
      shortcutAlready ? null : el("button", { class: "t-btn", onclick: () => { close(); bringIn(ok.map((c) => c.path), "shortcut", to); } }, "Shortcuts instead"),
      ok.length ? el("button", { class: "t-btn primary", onclick: async () => {
        close();
        let moved = 0;
        for (const c of ok) {
          try { const row = await api("POST", "/files/bring-in", { project: to, path: c.path, confirmed: true }); chosen = row.key; moved++; } catch (e) { failed(e); }
        }
        if (moved) say(`${moved === 1 ? "Moved in" : `${moved} moved in`} to ${projectName(to)}`);
        await load();
      } }, ok.length === 1 ? "Move it in" : `Move ${ok.length} in`) : null)));
  sheet.hidden = false;
}

// Dropped on the panel: brought in, asked how.
addEventListener("dragover", (e) => {
  if (![...(e.dataTransfer?.types || [])].includes("text/uri-list")) return;
  e.preventDefault();
  document.body.classList.add("dropping");
});
addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
addEventListener("drop", (e) => {
  document.body.classList.remove("dropping");
  const uris = (e.dataTransfer?.getData("text/uri-list") || "").split(/\r?\n/).filter((u) => u.startsWith("file://"));
  if (!uris.length) return;
  e.preventDefault();
  bringIn(uris.map((u) => decodeURIComponent(u.slice(7))));
});
