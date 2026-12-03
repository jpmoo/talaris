// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Files in what is written — a writing page, a canvas note: what the editor's
// `files` (editor.js) asks of the page. A file dropped or pasted is kept in the
// project's `Files/` (the core seals it there if the project is encrypted) and
// linked by its path; a link clicked opens the file in its application,
// through the page's bridge (files.py). `project()` is the project the words
// belong to. A page sets this once as `window.talarisFileDefaults`, so an
// editor made without it (a canvas note, inside the drawer) still has it.

"use strict";

// Kept pictures, as addresses an <img> can show: asked of the core once, by project and path.
const talarisPictures = new Map();
const TALARIS_PICTURE = /\.(png|jpe?g|gif|webp)$/i;

window.TalarisFiles = (api, project, bridge) => ({
  picture(path) {
    const of = project(), key = `${of}/${path}`;
    if (!talarisPictures.has(key)) {
      const type = { png: "image/png", gif: "image/gif", webp: "image/webp" }[path.split(".").pop().toLowerCase()] || "image/jpeg";
      const got = api("GET", `/projects/${encodeURIComponent(of)}/file/data?path=${encodeURIComponent(path)}`)
        .then(({ data }) => URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type })));
      // Not here yet (still on its way from another machine): asked again next time.
      got.catch(() => talarisPictures.delete(key));
      talarisPictures.set(key, got);
    }
    return talarisPictures.get(key);
  },
  attach(file) {
    return new Promise((ok, fail) => {
      const reader = new FileReader();
      reader.onerror = () => fail(new Error(`${file.name} could not be read`));
      reader.onload = () => {
        // A data: URL; what follows its comma is the file, base64.
        const data = String(reader.result).split(",", 2)[1] || "";
        // A picture pasted is always called image.png: named for when it came instead.
        const d = new Date(), two = (n) => String(n).padStart(2, "0");
        const pasted = /^image\/(png|jpeg|gif|webp)$/.exec(file.type || "");
        const name = pasted && /^(image|blob|unknown)?(\.\w+)?$/i.test(file.name || "")
          ? `Picture ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}.${pasted[1] === "jpeg" ? "jpg" : pasted[1]}`
          : file.name || "file";
        api("POST", `/projects/${encodeURIComponent(project())}/files`, { name, data }).then(ok, fail);
      };
      reader.readAsDataURL(file);
    });
  },
  open(path) {
    if (bridge()) bridge().openProjectFile(project(), path);
  },
});

/** Where a page is drawn to be read (markdown.js): pictures linked on a line of their own shown, as the editor shows them. */
window.TalarisFiles.show = (root, files) => {
  for (const p of root.querySelectorAll("p")) {
    const links = [...p.childNodes].filter((n) => n.nodeType !== 3 || n.textContent.trim());
    const path = (a) => { const h = a.getAttribute("href").slice("talaris-file:".length); try { return decodeURI(h).replace(/%28/g, "(").replace(/%29/g, ")"); } catch { return h; } };
    if (!links.length || !links.every((a) => a.matches && a.matches("a.chip-link.file") && TALARIS_PICTURE.test(path(a)))) continue;
    p.classList.add("pictures");
    for (const a of links) {
      const img = document.createElement("img");
      img.alt = a.textContent;
      files.picture(path(a)).then((url) => { img.src = url; a.title = a.textContent; a.replaceChildren(img); a.classList.add("picture"); }, () => {});
    }
  }
};

/** The picture on the clipboard, for a press with no keyboard (an iPad asks first, with its own Paste); null if there is none. */
window.TalarisFiles.fromClipboard = async () => {
  if (!window.TALARIS_WEB) {
    // The desktop's page may paste for itself: heard here first, so nothing else takes it, and words on the clipboard stay there.
    let file = null;
    const heard = (e) => { file = [...e.clipboardData.files].find((f) => f.type.startsWith("image/")) || null; e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener("paste", heard, true);
    document.execCommand("paste");
    window.removeEventListener("paste", heard, true);
    return file;
  }
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (type) return new File([await item.getType(type)], "image.png", { type });
  }
  return null;
};

/** Files chosen in the browser's own chooser (the web: a tablet's photographs, its camera). `accept` as an <input> takes it. */
window.TalarisFiles.choose = (accept, then) => {
  const input = document.createElement("input");
  Object.assign(input, { type: "file", multiple: true, accept: accept || "" });
  input.addEventListener("change", () => { if (input.files.length) then([...input.files]); });
  input.click();
};
