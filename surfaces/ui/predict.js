// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Predictive text in Talaris's own fields (DESIGN, *Predictive text*): what is being typed, finished from the library
// (core, predict.ts) and shown dimmed after the cursor. Tab takes it; anything else typed goes on as if it were not
// there. Every page's, started as it connects (surface.js, `connect`).
//
// Taken, a thing of the library goes in as a mention of it — `[@Charles Sampson](talaris:id)`, as the @ picker's do —
// where the field takes mentions (the editor's: packages/editor, guess.ts), and by name where it does not.
//
// Nothing is answered while the on-screen keyboard is up: its strip has them (kbstrip.py), to be tapped. What field has
// the keys is told to it, so a name tapped there goes in as a mention too.
//
// A field keeps out with `data-nopredict`.

"use strict";

window.Predict = (() => {
  const WAIT_MS = 60;
  const PLAIN = /^(text|search|)$/;
  let bridge = null;
  let ghost = null;    // the dimmed words, one for the page
  let guess = null;    // {p, el, before}
  let asked = 0, timer = 0;
  let held = null;     // the field with the keys
  // Asked and answered by number: the answer comes later, so a slow one never stops the page.
  const waiting = new Map();
  let asks = 0;
  const ask = (slot, words, then) => { waiting.set(++asks, then); bridge[slot](asks, words); };

  // ---------------------------------------------------------------- fields

  const MIRRORED = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "fontVariant", "letterSpacing", "wordSpacing", "textTransform", "textIndent", "lineHeight", "tabSize",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "boxSizing", "textAlign"];

  /** Where the cursor of a plain field is: its text up to there, laid out again in a box like it. */
  function caretOf(el) {
    const win = el.ownerDocument.defaultView, css = win.getComputedStyle(el), one = el.tagName === "INPUT";
    const m = el.ownerDocument.createElement("div");
    for (const k of MIRRORED) m.style[k] = css[k];
    Object.assign(m.style, { position: "fixed", left: "0", top: "0", visibility: "hidden", borderStyle: "solid", whiteSpace: one ? "pre" : "pre-wrap", overflowWrap: one ? "normal" : "break-word", width: one ? "auto" : `${el.offsetWidth}px` });
    m.textContent = el.value.slice(0, el.selectionStart);
    const at = el.ownerDocument.createElement("span");
    at.textContent = "​";
    m.append(at);
    el.ownerDocument.body.append(m);
    const box = el.getBoundingClientRect(), a = at.getBoundingClientRect();
    m.remove();
    const left = box.left + a.left - el.scrollLeft;
    // One line stands in the middle of its box, whatever its padding says.
    const top = one ? box.top + (box.height - a.height) / 2 : box.top + a.top - el.scrollTop;
    return left > box.right || top > box.bottom || top < box.top - 4 ? null : { left, top, bottom: top + a.height, right: box.right };
  }

  /** A field as this asks of it (guess.ts, `GuessField`), or null for one it keeps out of: a password, a number, an address. */
  function fieldOf(el) {
    if (!el || !el.closest || el.closest("[data-nopredict]")) return null;
    const own = el.closest(".cm-content");
    if (own) return own.talarisField ? { el: own, ...own.talarisField } : null;
    const box = el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && PLAIN.test(el.type || ""));
    if (!box || el.readOnly || el.disabled) return null;
    return {
      el, mentions: false,
      before() {
        const s = el.selectionStart;
        if (s === null || s !== el.selectionEnd || /^[^\s.,;:!?)\]}"”'’]/.test(el.value.slice(s))) return null;
        return el.value.slice(0, s);
      },
      caret: () => caretOf(el),
      put(typed, text) {
        const s = el.selectionStart;
        el.setRangeText(text, Math.max(0, s - typed), s, "end");
        // As typed: a page hears it as it hears a key.
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: text }));
      },
    };
  }

  // ---------------------------------------------------------------- shown

  function away() {
    clearTimeout(timer);
    asked++;
    guess = null;
    if (ghost) ghost.hidden = true;
  }

  function show(field, before, p) {
    const at = field.caret();
    // Found by a later name ("Samp"), a person is shown after an arrow, whole: what is typed is not how it starts.
    const begun = before.slice(before.length - p.typed);
    const rest = p.text.toLowerCase().startsWith(begun.toLowerCase()) ? p.text.slice(begun.length) : ` → ${p.text}`;
    if (!at || !rest) return away();
    const doc = field.el.ownerDocument, css = doc.defaultView.getComputedStyle(field.el);
    if (!ghost || ghost.ownerDocument !== doc) {
      ghost?.remove();
      ghost = doc.createElement("span");
      ghost.className = "predict-ghost";
      ghost.setAttribute("aria-hidden", "true");
    }
    (field.el.closest("dialog") || doc.body).append(ghost);
    Object.assign(ghost.style, { // look: over whatever the page has, in the field's own type
      position: "fixed", left: `${at.left}px`, top: `${at.top}px`, height: `${at.bottom - at.top}px`, lineHeight: `${at.bottom - at.top}px`, zIndex: "2147482000", // look: as above
      pointerEvents: "none", whiteSpace: "pre", overflow: "hidden", textOverflow: "ellipsis", opacity: "0.42", color: css.color, font: css.font, letterSpacing: css.letterSpacing,
      maxWidth: `${Math.max(0, Math.min(at.right ?? field.el.getBoundingClientRect().right, doc.defaultView.innerWidth) - at.left)}px`,
    });
    ghost.style.lineHeight = `${at.bottom - at.top}px`;
    ghost.textContent = rest;
    ghost.hidden = false;
    guess = { p, field, before };
  }

  function look(el) {
    away();
    if (!bridge) return;
    const field = fieldOf(el);
    const before = field && field.before();
    if (!before || !/\S$/.test(before)) return;
    const mine = asked;
    timer = setTimeout(() => ask("predict", before.slice(-200), (text) => {
      if (mine !== asked || !field.el.isConnected) return;
      let got = [];
      try { got = JSON.parse(text || "[]"); } catch { /* none */ }
      if (Array.isArray(got) && got[0] && field.before() === before) show(field, before, got[0]);
    }), WAIT_MS);
  }

  // ---------------------------------------------------------------- taken

  function take() {
    const { p, field } = guess;
    away();
    const thing = p.id || p.place;
    const named = (id) => field.put(p.typed, field.mentions && id ? `[@${p.text}](talaris:${id}) ` : p.text);
    // A page or a canvas with no entity yet has one made, to be mentioned by: asked for first, then put in.
    if (field.mentions && thing && !p.id) {
      const before = field.before();
      ask("predicted", JSON.stringify(p), (id) => { if (field.before() === before) named(id); });
      return;
    }
    named(p.id);
    ask("predicted", JSON.stringify(p), () => {});
  }

  // ---------------------------------------------------------------- heard

  /** A document's fields: the page's, and the canvas's frame's. */
  function watch(doc) {
    if (!doc || doc.talarisPredicts) return;
    doc.talarisPredicts = true;
    const win = doc.defaultView;
    // First of all, the editor's own Tab (a list's indent) among them: a guess on show is what Tab is for.
    win.addEventListener("keydown", (e) => {
      if (!guess) return;
      if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        take();
      } else if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) away();
    }, true);
    doc.addEventListener("input", (e) => { const el = e.target; if (e.isTrusted) queueMicrotask(() => look(el)); }, true);
    doc.addEventListener("focusin", (e) => {
      away();
      held = fieldOf(e.target);
      if (bridge && bridge.takesMentions) bridge.takesMentions(Boolean(held && held.mentions));
    }, true);
    doc.addEventListener("focusout", () => { if (held && held.mentions && bridge.takesMentions) bridge.takesMentions(false); held = null; }, true);
    for (const type of ["focusout", "pointerdown", "scroll", "wheel"]) doc.addEventListener(type, () => { if (guess) away(); }, { capture: true, passive: true });
    win.addEventListener("resize", () => { if (guess) away(); });
    // A frame of Talaris's own (the canvas), as it comes.
    const frames = () => doc.querySelectorAll("iframe").forEach((f) => {
      const into = () => { try { if (f.contentDocument?.body) watch(f.contentDocument); } catch { /* another site's */ } };
      if (!f.talarisPredicts) { f.talarisPredicts = true; f.addEventListener("load", into); }
      into();
    });
    frames();
    new win.MutationObserver((ms) => { if (ms.some((m) => [...m.addedNodes].some((n) => n.nodeName === "IFRAME" || (n.querySelector && n.querySelector("iframe"))))) frames(); }).observe(doc, { childList: true, subtree: true });
  }

  return {
    start(b) {
      // A phone's browser has its own, and no Tab.
      if (bridge || !b || !b.predict || (window.TALARIS_WEB && matchMedia("(pointer: coarse)").matches)) return;
      bridge = b;
      b.guessed.connect((n, text) => { const then = waiting.get(n); waiting.delete(n); if (then) then(text); });
      // One tapped in the keyboard's strip. A panel and its window share a bridge: only the one with the keys has it held.
      if (b.putIn) b.putIn.connect((typed, text) => { if (held && held.mentions && held.before() !== null) held.put(typed, text); });
      watch(document);
    },
  };
})();
