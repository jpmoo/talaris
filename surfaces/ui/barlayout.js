// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The bar's three regions and what is in each, in the order they come when
// nothing says otherwise — for the bar (bar.js), which lays itself out by it,
// and Settings, Bar (settings-io.js), where it is arranged.
//
// Any item may stand in any region, in a pill with others or in its own (each
// drawn as one where the bar's shape is pills; elsewhere only their order
// shows). Kept in the bar's settings as `pills`:
// {start: [[ids], [ids]], middle: [[ids]], end: [[ids]]}. Until something is
// moved there are none, and each region is one pill in its `order`, as it was
// before there were pills: {start: [ids], middle: [ids], end: [ids]}. A space
// among them is `gap1`, `gap2`, as many as are wanted. A pill that fills the open space beside it has a mark in it,
// `fill1-center`, saying so and where its items lie; in the pill, it goes where the pill goes.
// An id neither names (one new since it was saved) comes where it would by
// default, after the one it follows there.

const BarLayout = (() => {
  const REGIONS = BAR_LIST.regions; // barlist.js

  /**
   * What is off until it is asked for: shown only when the bar's `shown` names it, whatever `hidden` says — so
   * one new since the settings were saved does not turn up uninvited. Everything else is shown unless `hidden`
   * names it.
   */
  const OPT_IN = BAR_LIST.optIn;
  /**
   * Turning the screen (rotation.py) is off until asked for, except where a sensor turns it already (`sensor`): there
   * it was always on the bar, and stays so until hidden.
   */
  const optIn = (id, sensor) => OPT_IN.includes(id) || (id === "rotate" && !sensor);
  const isShown = (id, look, sensor = false) => (optIn(id, sensor) ? (look.shown || []).includes(id) : !(look.hidden || []).includes(id));
  /** The bar's settings with `id` shown or not: the change to save. */
  function showing(id, on, look, sensor = false) {
    if (optIn(id, sensor)) {
      const shown = new Set(look.shown || []);
      if (on) shown.add(id); else shown.delete(id);
      return { shown: [...shown] };
    }
    const hidden = new Set(look.hidden || []);
    if (on) hidden.delete(id); else hidden.add(id);
    return { hidden: [...hidden] };
  }

  /** A region's ids in the order kept, with any it does not name put where they come by default. */
  function ordered(region, order) {
    const all = REGIONS[region] || [];
    const kept = ((order || {})[region] || []).filter((id) => all.includes(id));
    const out = [...kept];
    all.forEach((id, i) => {
      if (out.includes(id)) return;
      // After the nearest one before it by default that is placed already; first if none is.
      let at = 0;
      for (let j = i - 1; j >= 0; j--) { const k = out.indexOf(all[j]); if (k >= 0) { at = k + 1; break; } }
      out.splice(at, 0, id);
    });
    return out;
  }

  // ------------------------------------------------------------ pills

  const LIBRARY = BAR_LIST.library;
  const NAMES = Object.keys(REGIONS);
  const UNITS = new Set([...NAMES.flatMap((r) => REGIONS[r]), ...Object.keys(LIBRARY)]);
  /** A space: wide where its pill fills the bar, a small gap elsewhere. */
  const isSpace = (id) => /^gap\d+$/.test(id);
  /** The mark of a pill that fills the open between those either side of it: nothing to see. */
  const FILL = /^fill\d+-(left|center|right)$/;
  const isFill = (id) => FILL.test(id);
  /** Where such a pill's items lie in it: "left", "center", "right"; or null, for one no wider than they are. */
  const fills = (pill) => { const mark = pill.find(isFill); return mark ? FILL.exec(mark)[1] : null; };
  const known = (id) => UNITS.has(id) || isSpace(id) || isFill(id);
  const holding = (pills, id) => {
    for (const region of NAMES) for (const [at, pill] of pills[region].entries()) if (pill.includes(id)) return { region, at, pill };
    return null;
  };

  /**
   * Every item's pill, hidden ones too, so one shown again comes back to its place. An item the settings do not name
   * (one new since) joins the one it follows by default; one of the library's has a pill of its own once shown.
   */
  function pills(look) {
    const kept = look.pills || {}, out = Object.fromEntries(NAMES.map((r) => [r, []])), seen = new Set();
    const any = NAMES.some((r) => (kept[r] || []).length);
    for (const region of NAMES) {
      for (const pill of any ? kept[region] || [] : [ordered(region, look.order)]) {
        let mark = false;
        const ids = pill.filter((id) => known(id) && !seen.has(id) && !(isFill(id) && mark) && ((mark = mark || isFill(id)), seen.add(id)));
        if (ids.some((id) => !isFill(id))) out[region].push(ids);
      }
    }
    for (const region of NAMES) REGIONS[region].forEach((id, i, all) => {
      if (seen.has(id)) return;
      seen.add(id);
      const after = all.slice(0, i).reverse().find((x) => holding(out, x));
      if (after) { const { pill } = holding(out, after); pill.splice(pill.indexOf(after) + 1, 0, id); }
      else if (out[region].length) out[region][0].unshift(id);
      else out[region].push([id]);
    });
    for (const id of look.shown || []) if (LIBRARY[id] && !seen.has(id)) out[LIBRARY[id].region].push([id]);
    return out;
  }

  const without = (from, ids) => Object.fromEntries(NAMES.map((r) => [r, from[r].map((p) => p.filter((id) => !ids.includes(id)))]));
  const tidy = (pills) => Object.fromEntries(NAMES.map((r) => [r, pills[r].filter((p) => p.some((id) => !isFill(id)))]));
  /**
   * `ids` (one item, or a pill's) taken to a new place: `{by, side}` beside an item in its pill, `{pillBy, side}` a
   * pill of their own beside the one `pillBy` is in, `{region}` a pill of their own at a region's end. `side` is
   * "before" or "after". Beside itself is no move.
   */
  function move(from, ids, to) {
    let beside = to.by || to.pillBy;
    if (to.pillBy && ids.includes(beside)) {
      // Out of the pill it is in, beside what is left of it: found by one that stays.
      const own = holding(from, beside);
      beside = own && own.pill.find((id) => !ids.includes(id) && !isFill(id));
      if (!beside) return from;
    }
    if (beside && (ids.includes(beside) || !holding(from, beside))) return from;
    const out = without(from, ids);
    if (to.by) {
      const { pill } = holding(out, beside);
      pill.splice(pill.indexOf(beside) + (to.side === "after" ? 1 : 0), 0, ...ids.filter((id) => !isFill(id))); // A pill joined to another is as that one is.
    } else if (to.pillBy) {
      const { region, at } = holding(out, beside);
      out[region].splice(at + (to.side === "after" ? 1 : 0), 0, [...ids]);
    } else if (out[to.region]) out[to.region].push([...ids]);
    return tidy(out);
  }
  /** One taken off for good: a space, or a library item, which has no place to come back to. */
  const drop = (from, id) => tidy(without(from, [id]));
  /** An id for one more space. */
  function newSpace(from) {
    let n = 1;
    while (holding(from, `gap${n}`)) n++;
    return `gap${n}`;
  }
  /** The pill `id` is in made to fill the space, its items lying `how`; or, with none, no wider than they are. */
  function filling(from, id, how) {
    const out = Object.fromEntries(NAMES.map((r) => [r, from[r].map((p) => (p.includes(id) ? p.filter((x) => !isFill(x)) : [...p]))]));
    let n = 1;
    while (NAMES.some((r) => out[r].some((p) => p.some((x) => x.startsWith(`fill${n}-`))))) n++;
    if (how) holding(out, id).pill.push(`fill${n}-${how}`);
    return out;
  }
  /**
   * All of it at once: "one" pill, a space either side of the middle, so with the bar filled it is the bar as it was;
   * "three", a pill a region; "each", every item in its own. Spaces are put afresh.
   */
  function preset(from, how) {
    const bare = tidy(without(from, NAMES.flatMap((r) => from[r].flat()).filter((id) => isSpace(id) || isFill(id))));
    const all = Object.fromEntries(NAMES.map((r) => [r, bare[r].flat()]));
    if (how === "one") return { start: [], middle: [[...all.start, "gap1", ...all.middle, "gap2", ...all.end]], end: [] };
    return tidy(Object.fromEntries(NAMES.map((r) => [r, how === "each" ? all[r].map((id) => [id]) : [all[r]]])));
  }

  /** The region an id belongs to. */
  const regionOf = (id) => Object.keys(REGIONS).find((r) => REGIONS[r].includes(id)) || null;

  return { REGIONS, LIBRARY, known, isSpace, isFill, fills, filling, pills, move, drop, newSpace, preset, holding, ordered, regionOf, OPT_IN, isShown, showing };
})();
