// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Settings: Plugins. Loaded after settings.js, as one of its sections (settings.html):
// a closure of its own (`Plugins`) keeping its own state, reading `shared` and settings.js's helpers, and offering
// other sections only what it returns.

"use strict";

const Plugins = (() => {
  // ---------------------------------------------------------------- plugins
  //
  // Each installed plugin (core, plugins.ts): whether it runs, and opened, what
  // it adds (its tools), what it may ask of Talaris — said before enabling, and
  // asked again when it is — its settings (a secret only as set or not), the
  // line it keeps about itself, and its log.

  const plOpen = new Set();
  const plLogShown = new Set();
  const KIND_WORD = { task: "tasks", project: "projects", event: "events", contact: "people", note: "notes" };
  const kindsSaid = (ks) => ks.map((k) => KIND_WORD[k] || k).join(", ");

  function plAsks(m) {
    const p = m.permissions;
    const items = [];
    if (p.read.length) items.push(`Read your ${kindsSaid(p.read)}`);
    if (p.write.length) items.push(`Make and change ${kindsSaid(p.write)}`);
    if (p.notify) items.push("Show notifications");
    if (!items.length) items.push("Nothing of Talaris");
    const said = [...(p.network.length ? [`Reaches ${p.network.join(", ")}`] : []), ...(p.files.length ? [`Uses ${p.files.join(", ")}`] : [])];
    return pel("div", {}, pel("ul", {}, ...items.map((x) => pel("li", {}, x))),
      said.length ? pel("p", { class: "note", style: "margin:0 0 6px" }, `It says it ${said.join("; ").replace(/^R/, "r").replace(/^U/, "u")} — said, not something Talaris can hold it to.`) : null);
  }

  // Settings → Types: each type's fields and profiles, and a task's statuses with what each means.
  const tyOpen = new Set(["task"]);
  const FIELD_KIND = { text: "text", richtext: "text, formatted", enum: "one of a list", date: "date", datetime: "date and time", datespan: "dates, from–to",
    boolean: "yes / no", number: "number", reference: "link", attachment: "files", url: "address" };
  const MEANS = { "not-started": "not started", "in-progress": "in progress", waiting: "waiting", done: "done", cancelled: "cancelled" };
  async function loadTypes() {
    let types;
    try { types = await core("GET", "/entity-types"); } catch (e) { $("type-list").replaceChildren(pel("p", { class: "note err" }, e.message)); return; }
    types = (Array.isArray(types) ? types : types.types || []).filter((t) => !t.archived);
    const byId = Object.fromEntries(types.map((t) => [t.id, t]));
    const label = (f) => f["talaris:label"] || f.key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
    $("type-list").replaceChildren(...types.map((t) => {
      const role = t["talaris:role"] || t.id;
      const open = tyOpen.has(role);
      const profiles = Object.keys(t.profiles || {});
      const head = pel("div", { class: "row net" },
        pel("span", { class: "name" }, `${t.name} `, pel("small", {}, [`${t.fields.length} fields`, profiles.length ? `read as ${kindsSaid(profiles)}` : ""].filter(Boolean).join(" · "))),
        pel("span", { class: "what" }, pel("button", { class: "t-btn", onclick: () => { if (open) tyOpen.delete(role); else tyOpen.add(role); loadTypes(); } }, open ? "Less" : "More")));
      const block = pel("div", { class: "mg-server" }, head);
      if (!open) return block;
      const body = pel("div", { class: "pl-body" });
      const task = (t.profiles || {}).task;
      if (task && task.status) {
        const field = t.fields.find((f) => f.key === task.status) || {};
        const labels = field["talaris:labels"] || {}, colors = field["talaris:colors"] || {};
        const done = new Set(task.completeValues || []), states = task.states || {};
        const unset = (field.options || []).filter((v) => !states[v]);
        body.append(pel("h3", {}, "Statuses"),
          ...(field.options || []).map((v) => pel("div", { class: "ty-st" },
            pel("span", { class: "dot", style: `background:${colors[v] || "var(--muted)"}` }), labels[v] || v,
            done.has(v) ? pel("span", { class: "fin" }, "finished") : null,
            pel("span", { class: "means" + (states[v] ? "" : " unset") }, states[v] ? `means ${MEANS[states[v]] || states[v]}` : "no meaning yet"),
            v === t["talaris:defaultStatus"] ? pel("span", { class: "fin" }, "new tasks start here") : null)),
          unset.length ? pel("p", { class: "note", style: "margin:4px 0" }, `A sync carries statuses once each has a meaning — ${unset.length === 1 ? "one still needs" : `${unset.length} still need`} one.`) : null,
          pel("div", { style: "margin:6px 0 10px" }, pel("button", { class: "t-btn", onclick: async () => {
            if (await StatusEditor.open({ taskType: t, api: core })) { say("Statuses saved"); loadTypes(); }
          } }, "Edit statuses")));
      }
      body.append(pel("h3", {}, "Fields"), pel("table", { class: "ty-fields" }, ...t.fields.map((f) =>
        pel("tr", {}, pel("td", {}, label(f)),
          pel("td", { class: "ty-kind" }, [FIELD_KIND[f.kind] || f.kind, f.kind === "reference" && byId[f.targetType] ? `to ${byId[f.targetType].name.toLowerCase()}` : "",
            f.many ? "several" : "", f.required ? "required" : "", f["talaris:auto"] ? "kept by Talaris" : ""].filter(Boolean).join(", "))))));
      for (const [kind, p] of Object.entries(t.profiles || {})) {
        // A slot is a field, or half of one (a span's start or end).
        const where = (v) => {
          const f = t.fields.find((x) => x.key === (typeof v === "string" ? v : v && v.field));
          return f ? (typeof v === "string" ? label(f) : `${label(f)}, ${f[`${v.part}Label`] ? f[`${v.part}Label`].toLowerCase() : v.part}`) : null;
        };
        const slots = Object.entries(p).map(([slot, v]) => [slot, where(v)]).filter(([, w]) => w);
        body.append(pel("h3", {}, `Read as ${KIND_WORD[kind] ? KIND_WORD[kind].replace(/s$/, "").replace(/^people$/, "person") : kind}`),
          pel("table", { class: "ty-fields" }, ...slots.map(([slot, w]) => pel("tr", {}, pel("td", {}, slot), pel("td", { class: "ty-kind" }, w)))));
      }
      block.append(body);
      return block;
    }));
  }

  // Windows → Always solid: apps whose windows are never see-through, by window class.
  function drawSolid() {
    shared.bridge.openWindows((text) => {
      const open = JSON.parse(text);
      const solid = (shared.cfg.windows.solid || []);
      const nameOf = (cls) => (open.find((o) => o.class === cls) || {}).name || cls;
      const put = (next) => save({ windows: { ...shared.cfg.windows, solid: next } });
      const rows = solid.map((cls) => pel("div", { class: "row" }, pel("span", { class: "name" }, nameOf(cls), nameOf(cls) !== cls ? pel("small", {}, cls) : null),
        pel("span", { class: "what" }, pel("button", { class: "t-btn", onclick: () => put(solid.filter((c) => c !== cls)) }, "Remove"))));
      const addable = open.filter((o) => !solid.includes(o.class));
      $("solid").replaceChildren(...rows,
        pel("div", { class: "row" }, pel("span", { class: "name" }, "Add", pel("small", {}, "From the apps with a window open now")),
          pel("span", { class: "what solid-add" }, ...(addable.length ? addable.map((o) => pel("button", { class: "t-btn", title: o.class, onclick: () => put([...solid, o.class]) }, o.name))
            : [pel("small", {}, "Every open app is already here")]))));
    });
  }

  // Dock → Your choices: what each app's dock menu was told — what a click does when it is open in
  // another project, and the project it is kept in — each put back to the default from here.
  let stayApps = null, stayProjects = null;
  const CHOICE = { new: "Opens a new window here", bring: "Sends it to where you are", go: "Goes to it" };
  async function drawStays() {
    if (!stayApps) stayApps = await new Promise((ok) => shared.bridge.applications((t) => ok(JSON.parse(t))));
    if (!stayProjects) { try { stayProjects = (await core("GET", "/projects")).filter((p) => !p.archived); } catch { stayProjects = []; } }
    const stays = shared.cfg.dock.stays || {};
    const chosen = shared.cfg.dock.elsewhere || {};
    const docs = shared.cfg.dock.docs || [];
    const appName = (key) => key.startsWith("doc:") ? (docs.find((d) => `doc:${d.id}` === key) || {}).name || "a document unpinned"
      : (stayApps.find((a) => a.id === key) || {}).name || key;
    const projName = (id) => (stayProjects.find((p) => p.id === id) || {}).name || "a project gone";
    $("stays-head").textContent = "Your choices";
    $("stays-note").textContent = "Set from an app's menu on the dock (right-click): what a click does when it is open in another project, and the project it is kept in. Everything else follows the defaults: apps that open new windows (browsers, terminals) open one here; the rest as Keys, Single-window apps says, or go to the project they are kept in.";
    const keys = [...new Set([...Object.keys(chosen), ...Object.keys(stays)])].sort((a, b) => appName(a).localeCompare(appName(b)));
    const rows = keys.map((key) => pel("div", { class: "row" }, pel("span", { class: "name" }, appName(key)),
      pel("span", { class: "what" },
        [chosen[key] ? CHOICE[chosen[key]] : "", stays[key] ? `kept in ${projName(stays[key])}` : ""].filter(Boolean).join(" · "),
        chosen[key] ? pel("button", { class: "t-btn", title: "Back to the default", onclick: () => { const n = { ...chosen }; delete n[key]; save({ dock: { elsewhere: n } }); } }, "Reset") : null,
        stays[key] ? pel("button", { class: "t-btn", title: "Kept in no project", onclick: () => { const n = { ...stays }; delete n[key]; save({ dock: { stays: n } }); } }, "Stop keeping") : null)));
    $("stays").replaceChildren(...(rows.length ? rows : [Kit.empty("None yet")]));
  }

  async function loadPlugins() {
    let rows;
    try { rows = await core("GET", "/plugins"); } catch (e) { $("plugin-list").replaceChildren(pel("p", { class: "note err" }, e.message)); return; }
    const redraw = () => loadPlugins();
    $("plugin-list").replaceChildren(...(rows.length ? rows.map((r) => {
      if (!r.manifest) {
        return pel("div", { class: "row mg-bad" }, pel("span", { class: "name" }, r.id, pel("small", {}, `Not a plugin Talaris can read: ${r.error}`)), pel("span", { class: "what" }));
      }
      const m = r.manifest;
      const open = plOpen.has(r.id);
      const asking = pel("div", {});
      const sw = Morgan.mgSwitch(r.enabled, async (on, s) => {
        // Enabling is asked: what it may ask of Talaris, said once more where the switch is.
        if (on && !s.dataset.armed) {
          s.dataset.armed = "1";
          plOpen.add(r.id);
          asking.replaceChildren(pel("div", { class: "kit-ask-box" }, pel("div", {}, `Enable ${m.name}? It may:`), plAsks(m),
            pel("div", { class: "acts" }, pel("button", { class: "t-btn", onclick: () => s.click() }, "Enable it"),
              pel("button", { class: "t-btn", onclick: () => { delete s.dataset.armed; asking.replaceChildren(); } }, "Not now"))));
          return;
        }
        delete s.dataset.armed;
        s.disabled = true;
        try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/enable`, { on }); say(on ? `${m.name} enabled` : `${m.name} stopped`); } catch (e) { say(e.message, true); }
        setTimeout(redraw, on ? 1200 : 300);
      }, r.enabled ? "Stop it" : "Enable it");
      const state = r.state === "disabled" ? "off" : r.state;
      const head = pel("div", { class: "row net" + (r.state === "crashed" ? " mg-bad" : "") },
        pel("span", { class: "name" }, `${m.name} `, pel("small", {}, [`${m.version}`, m.description, r.status, r.problem && r.state !== "running" ? r.problem : ""].filter(Boolean).join(" · "))),
        pel("span", { class: "what" }, pel("span", { class: `pl-state ${r.state}` }, state),
          // What it puts here itself (its actions `on` settings: a Sync now), while it runs.
          ...(r.state === "running" ? (m.actions || []).filter((a) => (a.on || []).includes("settings")).map((a) => pel("button", { class: "t-btn", onclick: async (e) => {
            const b = e.currentTarget;
            b.disabled = true;
            try { const res = await core("POST", `/plugins/${encodeURIComponent(r.id)}/actions/${encodeURIComponent(a.id)}`, { kind: "settings" }); say(res.text || `${a.label}: done`, res.error); }
            catch (err) { say(err.message, true); }
            b.disabled = false;
            redraw();
          } }, a.label)) : []),
          pel("button", { class: "t-btn", onclick: () => { if (open) plOpen.delete(r.id); else plOpen.add(r.id); redraw(); } }, open ? "Less" : "More"), sw));
      // One machine at a time (docs/SYNC.md): which runs it, and moving it here.
      const runHere = (now) => async () => {
        try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/run-here`, { now }); say(now ? `${m.name} runs here now` : `${m.name} will run here once its state has come`); }
        catch (e) { say(e.message, true); }
        setTimeout(redraw, 800);
      };
      const one = r.one ? pel("div", { class: "row" },
        pel("span", { class: "name" }, "Runs on", pel("small", {}, r.one.waiting ? `Here, once ${m.name} has handed over what it knows from the other machine`
          : r.one.here ? "This machine. Your other machines keep it idle" : r.one.on ? `${r.one.on}. Here it is kept idle, so the two never both run it` : "No machine yet")),
        pel("span", { class: "what" },
          r.one.here && !r.one.waiting ? pel("span", { class: "pl-state running" }, "here")
            : pel("button", { class: "t-btn", onclick: runHere(false) }, "Run it here"),
          r.one.waiting ? pel("button", { class: "t-btn", title: "Start it now, without waiting for the other machine (asleep or off)", onclick: runHere(true) }, "Start now") : null)) : null;
      const block = pel("div", { class: "mg-server" }, head, one, asking, Compare.plDecisions(r, redraw));
      if (!open) return block;
      const body = pel("div", { class: "pl-body" });
      body.append(pel("h3", {}, "It adds"),
        m.tools.length ? pel("ul", {}, ...m.tools.map((t) => pel("li", {}, `${t.name}${t.description ? ` — ${t.description}` : ""}`))) : pel("p", { class: "note" }, "No tools"),
        // Its windows: a web app each, in the launcher and the dock, on its key while it is enabled.
        (m.apps || []).length ? pel("ul", {}, ...m.apps.map((a) => pel("li", {}, `A window: ${a.name}${a.key ? `, on ${a.key.replace(/\s*,\s*/, "+").replace(/\s+/g, "+").toLowerCase().replace(/(^|\+)(\w)/g, (_m, p, c) => p + c.toUpperCase())}` : ""} — and in the launcher`))) : null,
        pel("p", { class: "note", style: "margin:0 0 6px" }, "Its tools reach Morgan, under Talaris's connection, with Allow, Ask or Off like any other."),
        pel("h3", {}, "It may ask of Talaris"), plAsks(m));
      if (m.settings.length) {
        body.append(pel("h3", {}, "Its settings"));
        const fields = {};
        // A switch or a choice is kept the moment it is set, as everywhere else in Settings; words wait for Save, or Enter.
        const keep = async (key, value) => {
          try { await core("PUT", `/plugins/${encodeURIComponent(r.id)}/settings`, { values: { [key]: value } }); say("Saved"); r.settings[key] = value; }
          catch (e) { say(e.message, true); redraw(); }
        };
        for (const def of m.settings) {
          const now = r.settings[def.key];
          let input;
          if (def.kind === "boolean") input = Morgan.mgSwitch(Boolean(now), (on, s) => { s.classList.toggle("on", on); keep(def.key, on); });
          else if (def.kind === "choice") input = Morgan.choiceOf((def.choices || []).map((c) => [c, c]), now, (v) => keep(def.key, v));
          else if (def.kind === "color") {
            // Chosen from the palette a calendar's color is, or typed.
            const hex = pel("input", { type: "text", class: "hex", value: now || "", placeholder: "#rrggbb", spellcheck: "false" });
            const swatches = () => Accounts.CAL_COLORS.map((col) => pel("button", { class: "cv-swatch" + (col === r.settings[def.key] ? " is-on" : ""), style: `background:${col}`, title: col,
              onclick: async () => { hex.value = col; await keep(def.key, col); input.replaceChildren(...swatches(), hex); } }));
            input = pel("span", { class: "cal-palette", style: "padding:0;justify-content:flex-end" });
            input.replaceChildren(...swatches(), hex);
            hex.addEventListener("change", async () => { const v = hex.value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) { await keep(def.key, v); input.replaceChildren(...swatches(), hex); } else say("A color is #rrggbb", true); });
          }
          else if (def.kind === "secret") input = pel("input", { type: "password", autocomplete: "off", placeholder: now && now.set ? "Set — type to replace" : "Not set" });
          else if (def.kind === "number") {
            const n = pel("input", { spellcheck: "false", autocomplete: "off", value: now ?? "" });
            input = Morgan.stepper(n, { min: 0 });
            fields[def.key] = () => (n.value === "" ? null : Number(n.value));
          } else input = pel("input", { type: "text", spellcheck: "false", autocomplete: "off", value: now ?? "" });
          if (def.kind === "text" || def.kind === "secret") fields[def.key] = () => (def.kind === "secret" ? (input.value ? input.value : undefined) : input.value);
          // Enter in a field saves, as it would anywhere: a key typed and left unsaved is a key lost.
          const typed = def.kind === "number" ? input.querySelector("input") : input;
          if (typed && typed.tagName === "INPUT") typed.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveBtn.click(); } });
          body.append(Morgan.mgRow(def.label, def.help || "", input));
        }
        const saveBtn = pel("button", { class: "t-btn", onclick: async () => {
          const values = {};
          for (const [k, get] of Object.entries(fields)) { const v = get(); if (v !== undefined) values[k] = v; }
          try { await core("PUT", `/plugins/${encodeURIComponent(r.id)}/settings`, { values }); say("Saved"); redraw(); } catch (e) { say(e.message, true); }
        } }, "Save");
        body.append(pel("div", { class: "row" }, pel("span", { class: "name" }), pel("span", { class: "what" }, saveBtn)));
      }
      const logBox = pel("div", { class: "pl-log", hidden: plLogShown.has(r.id) ? null : "" });
      if (plLogShown.has(r.id)) core("GET", `/plugins/${encodeURIComponent(r.id)}/log`).then((lines) => { logBox.textContent = lines.slice(-60).join("\n") || "Nothing logged yet."; logBox.scrollTop = logBox.scrollHeight; }, () => undefined);
      body.append(pel("div", { class: "acts", style: "margin-top:8px" },
        pel("button", { class: "t-btn", onclick: () => { if (plLogShown.has(r.id)) plLogShown.delete(r.id); else plLogShown.add(r.id); redraw(); } }, plLogShown.has(r.id) ? "Hide its log" : "Its log"),
        r.enabled ? pel("button", { class: "t-btn", onclick: async () => { try { await core("POST", `/plugins/${encodeURIComponent(r.id)}/restart`); say(`${m.name} restarted`); } catch (e) { say(e.message, true); } setTimeout(redraw, 1200); } }, "Restart") : null,
        twiceBtn("Uninstall", "Uninstall it?", async () => { try { await core("DELETE", `/plugins/${encodeURIComponent(r.id)}`); say(`${m.name} uninstalled`); } catch (e) { say(e.message, true); } redraw(); })),
        logBox, pel("p", { class: "note" }, `${[m.author, m.license].filter(Boolean).join(" · ")}${m.homepage ? ` · ${m.homepage}` : ""} · ${r.dir}`));
      block.append(body);
      return block;
    }) : [Kit.empty("None installed yet")]));
  }

  /**
   * What a plugin has put to the person (plugins.ts, `talaris/decide`): shown
   * whether or not the plugin is opened, each with what it is about side by
   * side and its answers as buttons; an answer goes back to the plugin.
   */

  return { drawStays, drawSolid, plOpen, loadPlugins, loadTypes };
})();
