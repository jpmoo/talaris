// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The dock's page: draws the items the process sends — section by section, a
// rule between — and says what was pressed, dragged or asked for. It decides nothing.

"use strict";

let bridge = null;
// Ctrl-click on the dock, off its items (whose Ctrl-click is Settings' to say): tucked away for now,
// back when the pointer touches its edge (surfaces.py, tuck).
document.addEventListener("click", (e) => {
  if (!e.ctrlKey || !bridge || !bridge.tuck || e.target.closest(".bar-item")) return;
  e.preventDefault();
  e.stopPropagation();
  bridge.tuck();
}, true);

let leaving = null; // the slide back into hiding, held until the dock is taken away
let listing = [];

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function item(app) {
  const b = el("button", "bar-item app"), tip = AppItem.tip(app);
  b.dataset.key = app.key;
  // What it trades places with when dragged: the pinned among the pinned of its section, the rest among the rest.
  b.dataset.kin = `${app.place} ${app.pinned || app.pinnedIn ? "pinned" : "open"}`;
  if (tip) b.title = tip;
  // The focused window is shown by its mark alone, not a box round the icon.
  AppItem.face(b, app);
  AppItem.marks(b, app);

  // Shift and Ctrl each do one of the three a press can (its menu's "When pressed…").
  // At rest on it a moment, its windows' pictures; moving on from one, the next's at once.
  b.addEventListener("pointerenter", () => {
    clearTimeout(previewSoon);
    previewSoon = setTimeout(() => {
      const r = b.getBoundingClientRect();
      if (bridge) { bridge.preview(app.key, r.left + r.width / 2); previewing = true; }
    }, previewing ? PREVIEW_NEXT_MS : PREVIEW_REST_MS);
  });
  b.addEventListener("pointerleave", () => clearTimeout(previewSoon));
  b.addEventListener("pointerdown", () => { clearTimeout(previewSoon); previewing = false; if (bridge) bridge.preview("", 0); });
  b.addEventListener("click", (e) => {
    if (dragged || !bridge) return;
    const mod = e.shiftKey ? "shift" : e.ctrlKey ? "ctrl" : "";
    if (mod && bridge.pressWith) bridge.pressWith(app.key, mod);
    else bridge.press(app.key);
  });
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const r = b.getBoundingClientRect();
    if (bridge) bridge.menu(app.key, Math.round(r.left + r.width / 2));
  });
  b.addEventListener("pointerdown", (e) => startDrag(e, b));
  return b;
}

// A right-click on the dock but on none of its items: the dock's own menu (dock.py, BARE).
addEventListener("contextmenu", (e) => {
  if (e.defaultPrevented || !bridge || !e.target.closest("#dock")) return;
  e.preventDefault();
  bridge.menu("(dock)", Math.round(e.clientX));
});

const PREVIEW_REST_MS = 350, PREVIEW_NEXT_MS = 60;
let previewSoon = 0, previewing = false;
let pills = false;
function draw(next) {
  listing = next;
  // Pinned everywhere; this project's; other projects': as one dock with rules between, or as a pill each (Settings, Dock, Groups).
  const groups = AppItem.sections(listing).map((g) => g.map(item));
  document.getElementById("dock").replaceChildren(...groups.flatMap((g, i) => {
    if (pills) { const p = el("div", "pill"); p.append(...g); return [p]; }
    return i ? [el("span", "rule"), ...g] : g;
  }));
}

// ---------------------------------------------------------------- dragging
//
// An item held and moved along the dock trades places with the neighbor it
// passes the middle of; let go, the order is sent to be kept. Each stays in
// its section, the pinned among the pinned and the rest among the rest —
// moving one across is what Pin and Unpin are for.

let dragged = false;
function startDrag(e, button) {
  if (e.button !== 0) return;
  let lastX = e.clientX;
  let moving = false;
  dragged = false;
  const move = (ev) => {
    if (!moving && Math.abs(ev.clientX - e.clientX) < 6) return;
    moving = dragged = true;
    button.classList.add("dragging");
    const kin = [...document.querySelectorAll("#dock .app")].filter((b) => b.dataset.kin === button.dataset.kin);
    for (const other of kin) {
      if (other === button) continue;
      const r = other.getBoundingClientRect();
      const mid = r.left + r.width / 2;
      const going = ev.clientX - lastX;
      if (going > 0 && ev.clientX > mid && button.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) {
        other.after(button);
      } else if (going < 0 && ev.clientX < mid && button.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING) {
        other.before(button);
      }
    }
    lastX = ev.clientX;
  };
  const up = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    button.classList.remove("dragging");
    if (moving && bridge) {
      bridge.order(JSON.stringify([...document.querySelectorAll("#dock .app")].map((b) => b.dataset.key)));
    }
    // The click that ends a drag is not a press.
    setTimeout(() => { dragged = false; }, 0);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
}

// ---------------------------------------------------------------- dropping
//
// A file or a link let go on the dock: pinned, to this project, as a document.
addEventListener("dragover", (e) => {
  const types = [...(e.dataTransfer?.types || [])];
  if (!types.includes("text/uri-list") && !types.includes("Files")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "link";
  document.body.classList.add("dropping");
});
addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
addEventListener("drop", (e) => {
  document.body.classList.remove("dropping");
  const uris = e.dataTransfer?.getData("text/uri-list") || "";
  if (!uris.trim()) return;
  e.preventDefault();
  if (bridge) bridge.dropped(uris);
});

// ---------------------------------------------------------------- magnifying
//
// Each item swells by how near the pointer is to its middle, falling off over
// about three items' width, up to the size Settings gives (100 is off). The
// items grow in place, so their neighbors make room.
let magnify = 100;
const dockEl = document.getElementById("dock");
dockEl.addEventListener("pointermove", (e) => {
  if (magnify <= 100) return;
  for (const b of dockEl.querySelectorAll(".app")) {
    const r = b.getBoundingClientRect();
    const near = Math.max(0, 1 - Math.abs(e.clientX - (r.left + r.width / 2)) / 110);
    b.style.setProperty("--s", (1 + (magnify / 100 - 1) * near * near).toFixed(3));
  }
});
dockEl.addEventListener("pointerleave", () => {
  previewing = false;
  for (const b of dockEl.querySelectorAll(".app")) b.style.removeProperty("--s");
});

Surface.connect({
  onState: (s) => {
    document.body.dataset.edge = s.edge || "bottom";
    const look = s.look || {};
    magnify = Number(look.magnify ?? 100);
    // The icons at rest, as Settings sizes them; the dock is as tall as they need.
    document.body.style.setProperty("--icon", `${Number(look.iconSize ?? 24)}px`);
    document.body.style.setProperty("--alpha", `${look.opacity ?? 100}%`);
    document.body.dataset.outline = look.outline || "line";
    const wasPills = pills;
    pills = look.groups === "pills";
    document.body.dataset.groups = pills ? "pills" : "one";
    if (pills !== wasPills && listing) draw(listing);
    if (look.shadow) document.body.dataset.shadow = "1"; else delete document.body.dataset.shadow;
    // Out from hiding, in the dock's own motion: slide, or none.
    // And back into hiding the same way (`leaving`: dock.py, _slide_out), held at the edge until it is taken away.
    const motion = look.motion || "slide";
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const away = (s.edge || "bottom") === "bottom" ? "translateY(110%)" : "translateY(-110%)";
    const pace = { slow: 1.6, normal: 1, fast: .6, fastest: .3 }[look.speed] || 1;
    const ease = getComputedStyle(document.documentElement).getPropertyValue("--ease").trim() || "ease";
    if (leaving) { leaving.cancel(); leaving = null; }
    if (s.leaving && motion === "slide" && !still) {
      leaving = document.getElementById("dock").animate([{ transform: "none" }, { transform: away }], { duration: Math.round(260 * pace), easing: ease, fill: "forwards" });
    } else if (s.arrived && motion === "slide" && !still) {
      const coming = document.getElementById("dock").animate([{ transform: away }, { transform: "none" }], { duration: Math.round(260 * pace), easing: ease });
      coming.onfinish = () => bridge && bridge.drawn();
    } else if (s.arrived) {
      requestAnimationFrame(() => requestAnimationFrame(() => bridge && bridge.drawn()));
    }
  },
}).then((b) => {
  bridge = b;
  // A press on the surface, off the dock itself: a dock that hides goes at once.
  addEventListener("pointerdown", (e) => { if (!e.target.closest("#dock")) b.pressedOff(); });
  // Where the dock is across its surface, which is the screen's width: while the pointer is near, it stays (dock.py, Dock.span).
  const dock = document.getElementById("dock");
  const tell = () => {
    const r = dock.getBoundingClientRect();
    if (r.width && innerWidth) b.span(r.left / innerWidth, r.right / innerWidth);
  };
  new ResizeObserver(tell).observe(dock);
  addEventListener("resize", tell);
  b.windows.connect((text) => draw(JSON.parse(text)));
  b.listing((text) => { try { draw(JSON.parse(text)); } catch { /* none yet */ } });
});
