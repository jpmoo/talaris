// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Comparing writing: a plugin's decisions, side by side. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Compare`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Compare = (() => {
  // ---------------------------------------------------------------- comparing writing

  /** Two texts line by line (the longest run they share): each line kept, only here, or only there. */
  function diffLines(a, b) {
    const x = a.split("\n"), y = b.split("\n");
    // Too long to compare in the page: each whole, one after the other.
    if (x.length * y.length > 4_000_000) return [...x.map((line) => ({ t: "here", line })), ...y.map((line) => ({ t: "there", line }))];
    const n = x.length, m = y.length;
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (x[i] === y[j]) { out.push({ t: "same", line: x[i] }); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: "here", line: x[i++] });
      else out.push({ t: "there", line: y[j++] });
    }
    while (i < n) out.push({ t: "here", line: x[i++] });
    while (j < m) out.push({ t: "there", line: y[j++] });
    return out;
  }

  /** The two as one, to start a merge from: what they share once, and where they differ, this side's lines then the other's. */
  function mergeDraft(ops) {
    const out = [];
    let here = [], there = [];
    const flush = () => { out.push(...here, ...there); here = []; there = []; };
    for (const o of ops) {
      if (o.t === "same") { flush(); out.push(o.line); } else (o.t === "here" ? here : there).push(o.line);
    }
    flush();
    return out.join("\n");
  }

  /** The lines, marked by where they are: in both, only on this side, only on the other. */
  function diffView(ops, sides) {
    return pel("div", { class: "pl-diff" }, ...ops.map((o) => pel("div", { class: `dl ${o.t}`, title: o.t === "same" ? "In both" : `Only in ${o.t === "here" ? sides[0] : sides[1]}` },
      pel("span", { class: "dm" }, o.t === "same" ? "" : o.t === "here" ? "◀" : "▶"), pel("span", { class: "dt" }, o.line || " "))));
  }

  /** The merge, written: the differences above, the draft to change below; saved, it is what both sides hold. */
  function mergeSheet(plugin, d, field, done) {
    const sides = d.sides || ["This side", "The other"];
    const ops = diffLines(field.here || "", field.there || "");
    const box = pel("textarea", { class: "pl-merge-text", spellcheck: "true" });
    box.value = mergeDraft(ops);
    const err = pel("p", { class: "note err" });
    const sheet = pel("div", { class: "kit-scrim" });
    const close = () => sheet.remove();
    sheet.append(pel("div", { class: "kit-sheet mg-sheet-box pl-merge" },
      pel("span", { class: "label" }, `Merge · ${d.title}`),
      pel("div", { class: "pl-legend" }, pel("span", { class: "dl here" }, `◀ only in ${sides[0]}`), pel("span", { class: "dl there" }, `▶ only in ${sides[1]}`)),
      diffView(ops, sides),
      pel("p", { class: "note", style: "margin:4px 0 2px" }, "The merged words, starting from both — what you save here is what both sides will hold."),
      box, err,
      pel("div", { class: "kit-foot" }, pel("button", { class: "t-btn", onclick: close }, "Cancel"), pel("button", { class: "t-btn primary", onclick: async (e) => {
        e.target.disabled = true;
        try { await core("POST", `/plugins/${encodeURIComponent(plugin)}/decide`, { item: d.id, choice: "merge", value: box.value }); say("Merged"); close(); done(); }
        catch (x) { err.textContent = x.message; e.target.disabled = false; }
      } }, "Save to both"))));
    document.body.append(sheet);
    box.focus();
  }

  function plDecisions(r, redraw) {
    // Those a plugin asks in a place of their own (Tasks…) are asked there, not here.
    const items = (r.decisions || []).filter((d) => !d.on);
    if (!items.length) return null;
    return pel("div", { class: "kit-ask-box pl-decide" },
      pel("h3", {}, `To decide · ${items.length}`),
      ...items.slice(0, 50).map((d) => {
        const [here, there] = d.sides || ["", ""];
        // Writing is shown as its lines, marked by where each is; anything else as each side's value.
        const plain = (d.fields || []).filter((f) => !f.text), texts = (d.fields || []).filter((f) => f.text);
        const table = plain.length ? pel("table", { class: "pl-fields" },
          here || there ? pel("tr", {}, pel("th", {}), pel("th", {}, here), pel("th", {}, there)) : null,
          ...plain.map((f) => pel("tr", {}, pel("td", { class: "pl-label" }, f.label), pel("td", {}, f.here ?? "—"), pel("td", {}, f.there ?? "—")))) : null;
        const diffs = texts.map((f) => pel("div", {}, pel("div", { class: "pl-legend" }, pel("span", { class: "pl-label" }, f.label),
          pel("span", { class: "dl here" }, `◀ only in ${here}`), pel("span", { class: "dl there" }, `▶ only in ${there}`)), diffView(diffLines(f.here || "", f.there || ""), [here, there])));
        const buttons = d.choices.map((c) => c.edit ? pel("button", { class: "t-btn", onclick: () => mergeSheet(r.id, d, texts[0] || { here: "", there: "" }, () => setTimeout(redraw, 600)) }, c.label) : pel("button", { class: "t-btn", onclick: async (e) => {
          for (const b of e.target.parentElement.querySelectorAll("button")) b.disabled = true;
          try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/decide`, { item: d.id, choice: c.key }); say("Done"); } catch (err) { say(err.message, true); }
          setTimeout(redraw, 600);
        } }, c.label));
        return pel("div", { class: "pl-item" }, pel("div", { class: "pl-q" }, d.title), d.detail ? pel("p", { class: "note", style: "margin:2px 0 6px" }, d.detail) : null, table, ...diffs,
          pel("div", { class: "acts" }, ...buttons));
      }),
      items.length > 50 ? pel("p", { class: "note" }, `And ${items.length - 50} more, after these.`) : null);
  }

  async function installPlugin(from, replace = false) {
    $("plugin-msg").textContent = "Installing…";
    $("plugin-msg").className = "note";
    try {
      const m = await core("POST", "/plugins/install", { from, replace });
      $("plugin-msg").textContent = `${m.name} is installed. It is not running until you enable it.`;
      Plugins.plOpen.add(m.id);
      Plugins.loadPlugins();
    } catch (e) {
      // Installed already: offered as an update, in so many words.
      if (/already installed/.test(e.message) && !replace) {
        $("plugin-msg").replaceChildren(`${e.message}. `, pel("button", { class: "t-btn", onclick: () => installPlugin(from, true) }, "Replace it with this one"));
        return;
      }
      $("plugin-msg").textContent = e.message;
      $("plugin-msg").className = "note err";
    }
  }
  $("plugin-folder").addEventListener("click", () => shared.bridge.choose("plugin"));
  $("plugin-clone").addEventListener("click", () => { const v = $("plugin-git").value.trim(); if (v) installPlugin(v); });

  return { installPlugin, plDecisions };
})();
